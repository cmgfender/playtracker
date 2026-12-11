// Release audit Dec 11 (areas ios and tv), the server side: the copies the iPhone sets aside when two
// devices changed the iCloud library are listed and downloadable (IOS-3), the iPhone's engine starts
// with no daily backups (IOS-11), and a TV whose "paired" reply was lost gets its token on the next
// poll (TV-10).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/server.js';
import { listBackups, isBackupName } from '../src/services/backup.js';

const quiet = { info() {}, warn() {}, error() {} };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vestigo-ios-audit-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

async function listen(app) {
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${app.server.address().port}/api/v1`;
}

test('IOS-3: iCloud set-aside copies are listed as kind icloud, downloadable, and never pruned by the schedule', async () => {
  const dir = path.join(tmp, 'lib');
  fs.mkdirSync(path.join(dir, 'backups'), { recursive: true });
  const app = createApp({ dbFile: path.join(dir, 'vestigo.db'), password: '', log: quiet, scheduler: false });
  try {
    const names = ['vestigo-before-icloud-2026-12-11-162609.db', 'vestigo-from-icloud-2026-12-10-080000.db'];
    for (const n of names) fs.writeFileSync(path.join(dir, 'backups', n), `copy ${n}`);
    // a -wal beside one and an unrelated file: neither is a backup
    fs.writeFileSync(path.join(dir, 'backups', `${names[0]}-wal`), 'w');
    fs.writeFileSync(path.join(dir, 'backups', 'vestigo-before-icloud-notadate.db'), 'x');
    for (const n of names) assert.ok(isBackupName(n), n);
    assert.ok(!isBackupName(`${names[0]}-wal`));
    assert.ok(!isBackupName('../vestigo-before-icloud-2026-12-11-162609.db'));

    const listed = listBackups(path.join(dir, 'backups'));
    assert.deepEqual(listed.map((b) => [b.name, b.kind]).sort(), names.map((n) => [n, 'icloud']).sort());

    const base = await listen(app);
    const st = await (await fetch(`${base}/backups`)).json();
    assert.deepEqual(st.files.map((f) => f.kind), ['icloud', 'icloud']);
    assert.equal(st.count, 0, 'only scheduled copies count as the schedule\'s');
    const dl = await fetch(`${base}/backups/${names[0]}`);
    assert.equal(dl.status, 200);
    assert.equal(await dl.text(), `copy ${names[0]}`);

    // a scheduled backup with Keep 1 removes older scheduled copies only
    app.app.settings.set({ backup_keep: 1 });
    app.app.backups.run();
    app.app.backups.run();
    const after2 = listBackups(path.join(dir, 'backups'));
    assert.equal(after2.filter((b) => b.kind === 'icloud').length, 2);
    assert.equal(after2.filter((b) => b.kind === 'scheduled').length, 1);
  } finally { app.close(); }
});

test('IOS-11: the iPhone engine has no daily backups unless they are turned on; a server keeps them', () => {
  const phone = createApp({ dbFile: path.join(tmp, 'phone.db'), password: '', log: quiet, scheduler: false, runtime: 'ios' });
  try {
    assert.equal(phone.app.settings.get('backup_mode'), 'off');
    assert.equal(phone.app.backups.nextAt(), null);
    assert.equal(phone.app.backups.status().enabled, false);
    phone.app.settings.set({ backup_mode: 'weekly' }); // turned on by the person: kept
    assert.equal(phone.app.settings.get('backup_mode'), 'weekly');
    assert.ok(phone.app.backups.nextAt() != null);
  } finally { phone.close(); }
  const server = createApp({ dbFile: path.join(tmp, 'server.db'), password: '', log: quiet, scheduler: false });
  try { assert.equal(server.app.settings.get('backup_mode'), 'daily'); } finally { server.close(); }
});

test('TV-10: a lost "paired" reply: the next poll gets the same token, for a minute', async () => {
  const app = createApp({ dbFile: ':memory:', password: 'hunter22', log: quiet, scheduler: false });
  const realNow = Date.now;
  try {
    const base = await listen(app);
    const login = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'hunter22' }) });
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const start = await (await fetch(`${base}/pair`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).json();
    const ok = await fetch(`${base}/pair/approve`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify({ code: start.code }) });
    assert.equal(ok.status, 200);
    const first = await (await fetch(`${base}/pair/${start.id}`)).json();
    assert.equal(first.status, 'paired');
    // the reply was lost: the TV asks again
    const second = await fetch(`${base}/pair/${start.id}`);
    assert.equal(second.status, 200);
    assert.equal((await second.json()).token, first.token);
    // a minute later it is gone
    Date.now = () => realNow() + 61_000;
    assert.equal((await fetch(`${base}/pair/${start.id}`)).status, 404);
  } finally { Date.now = realNow; app.close(); }
});
