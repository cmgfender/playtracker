import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as engine from '../src/embedded.js';
import { takeSecrets, putSecrets } from '../src/services/secrets.js';

async function request(method, path, body) {
  const r = await engine.handle({method, url:'/api/v1'+path,
    headers:{host:'local', 'content-type':'application/json'},
    body:body ? Buffer.from(JSON.stringify(body)).toString('base64') : null});
  return {status:r.status,data:JSON.parse(Buffer.from(r.body).toString() || 'null')};
}

test('restore requires a fresh review if notes change only in the saved copy WAL', async t => {
  const dir = mkdtempSync(join(tmpdir(),'vestigo-restore-'));
  const dbFile = join(dir,'library.db');
  t.after(() => { engine.stop(); rmSync(dir,{recursive:true,force:true}); });
  engine.start({dbFile,scheduler:false,platforms:[]});
  const post = (path, body={}) => request('POST',path,body);
  const added = await post('/games',{title:'Saved',history:{year:2005,minutes:150}});
  const point = await post('/backups');
  const file = join(dir,'backups',point.data.name);
  const route = '/backups/'+point.data.name+'/restore';
  const db = new DatabaseSync(file);
  try {
    db.exec('PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0;');
    const preview = await post(route+'?dry_run=true');
    assert.equal(preview.status,200);
    const before = statSync(file);
    db.prepare('UPDATE games SET notes=? WHERE id=?').run('Edited on the saved copy',added.data.id);
    assert.equal(statSync(file).size,before.size);
    assert.equal(statSync(file).mtimeMs,before.mtimeMs);
    const applied = await post(route,{token:preview.data.token});
    assert.equal(applied.status,409);
    assert.match(applied.data.error,/changed/i);
    const read = async () => (await request('GET','/games/'+added.data.id)).data.notes;
    assert.ok(!(await read()));
    const fresh = await post(route+'?dry_run=true');
    assert.equal(fresh.data.games.modified,1);
    assert.ok(!JSON.stringify(fresh.data).includes('Edited on the saved copy'));
    assert.equal((await post(route,{token:fresh.data.token})).status,200);
    assert.equal(await read(),'Edited on the saved copy');
  } finally { db.close(); }
});

function handoff(t) {
  const db = new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec('CREATE TABLE accounts(id INTEGER PRIMARY KEY, platform TEXT, config TEXT, state TEXT, created_at INTEGER); CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT)');
  db.prepare("INSERT INTO accounts VALUES (1,'steam',?,'{}',123)").run(JSON.stringify({steam_id:'first',api_key:'synthetic-key'}));
  db.prepare('INSERT INTO settings VALUES (?,?)').run('yamtrack_url',JSON.stringify('https://one.invalid'));
  db.prepare('INSERT INTO settings VALUES (?,?)').run('yamtrack_password',JSON.stringify('synthetic-password'));
  return {db, envelope:takeSecrets(db)};
}

test('a replacement account cannot inherit an old sign-in when SQLite reuses its ID',t=>{
  const {db,envelope} = handoff(t);
  db.exec('DELETE FROM accounts');
  db.prepare("INSERT INTO accounts(platform,config,state,created_at) VALUES ('steam',?,'{}',456)").run(JSON.stringify({steam_id:'second'}));
  assert.equal(db.prepare('SELECT id FROM accounts').get().id,1);
  putSecrets(db,envelope);
  assert.deepEqual(JSON.parse(db.prepare('SELECT config FROM accounts').get().config),{steam_id:'second'});
});

test('the old sync service password stays cleared if the destination changes',t=>{
  const {db,envelope} = handoff(t);
  db.prepare("UPDATE settings SET value=? WHERE key='yamtrack_url'").run(JSON.stringify('https://two.invalid'));
  putSecrets(db,envelope);
  assert.equal(db.prepare("SELECT count(*) n FROM settings WHERE key='yamtrack_password'").get().n,0);
});

test('sign-ins cleared after a successful handoff stay cleared on the next launch',t=>{
  const {db,envelope} = handoff(t);
  assert.equal(putSecrets(db,envelope),2);
  db.exec("DELETE FROM settings WHERE key='yamtrack_password'");
  assert.equal(putSecrets(db,envelope),0);
});

test('an older or unrelated Keychain item leaves the right copy able to recover later', t => {
  const { db, envelope } = handoff(t);
  const other = handoff(t).envelope;
  assert.notEqual(envelope.copy, other.copy);
  assert.equal(putSecrets(db, { ...envelope, v: 1 }), 0);
  assert.equal(putSecrets(db, other), 0);
  assert.equal(putSecrets(db, JSON.stringify(envelope)), 2);
  assert.equal(putSecrets(db, envelope), 0);
});

test('a failed write rolls back both the sign-ins and their one-time marker', t => {
  const { db, envelope } = handoff(t);
  db.exec("CREATE TRIGGER fail BEFORE INSERT ON settings BEGIN SELECT RAISE(ABORT, 'interrupted'); END");
  assert.throws(() => putSecrets(db, envelope), /interrupted/);
  assert.equal(JSON.parse(db.prepare('SELECT config FROM accounts').get().config).api_key, undefined);
  db.exec('DROP TRIGGER fail');
  assert.equal(putSecrets(db, envelope), 2);
});

test('a changed IGDB client gets neither the old secret nor its cached token', t => {
  const { db, envelope } = handoff(t);
  assert.equal(putSecrets(db, envelope), 2);
  const put = db.prepare('INSERT OR REPLACE INTO settings VALUES (?,?)');
  put.run('igdb_client_id', '"first"');
  put.run('igdb_client_secret', '"synthetic"');
  put.run('igdb_token', '{"token":"synthetic"}');
  const next = takeSecrets(db);
  put.run('igdb_client_id', '"second"');
  put.run('yamtrack_password', '""');
  assert.equal(putSecrets(db, next), 1);
  assert.deepEqual(db.prepare('SELECT key FROM settings ORDER BY key').all().map(r => r.key),
    ['igdb_client_id', 'yamtrack_password', 'yamtrack_url']);
  assert.equal(db.prepare("SELECT value FROM settings WHERE key='yamtrack_password'").get().value, '""');
});

test('an existing empty token field survives recovery, a newly entered token blocks it', t => {
  const { db, envelope } = handoff(t);
  assert.equal(putSecrets(db, envelope), 2);
  db.prepare('UPDATE accounts SET state=?').run(JSON.stringify({ access_token: null, refresh_token: 'test' }));
  const first = takeSecrets(db);
  assert.equal(putSecrets(db, first), 3);
  const second = takeSecrets(db);
  db.prepare('UPDATE accounts SET state=?').run(JSON.stringify({ access_token: 'replacement' }));
  assert.equal(putSecrets(db, second), 1);
  const account = db.prepare('SELECT config, state FROM accounts').get();
  assert.equal(JSON.parse(account.config).api_key, undefined);
  assert.deepEqual(JSON.parse(account.state), { access_token: 'replacement' });
});
