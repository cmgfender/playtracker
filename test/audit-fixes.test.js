// Release audit (Dec 11) fixes: each test is the audit's repro, failing before its fix.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/server.js';

const quiet = { info() {}, warn() {}, error() {}, debug() {} };
async function start() {
  const inst = createApp({ dbFile: ':memory:', log: quiet, scheduler: false, password: '' });
  await new Promise((r) => inst.server.listen(0, '127.0.0.1', r));
  const api = `http://127.0.0.1:${inst.server.address().port}/api/v1`;
  const call = async (method, p, body) => {
    const res = await fetch(api + p, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    let json; try { json = JSON.parse(text); } catch { json = text; }
    return { status: res.status, body: json };
  };
  const stop = () => { inst.server.closeAllConnections?.(); inst.close(); };
  return { inst, api, call, stop };
}

describe('SEC-1: the Yamtrack password stays with its address', () => {
  test('changing the address or username drops the saved password', async () => {
    const s = await start();
    try {
      await s.call('PUT', '/settings', { yamtrack_url: 'http://yamtrack.invalid:8000', yamtrack_username: 'owner', yamtrack_password: 'SECRET' });
      assert.equal((await s.call('GET', '/settings')).body.yamtrack_password_set, true);
      await s.call('PUT', '/settings', { yamtrack_url: 'http://other.invalid:8000' });
      assert.equal((await s.call('GET', '/settings')).body.yamtrack_password_set, false);
      await s.call('PUT', '/settings', { yamtrack_url: 'http://other.invalid:8000', yamtrack_password: 'NEW' });
      await s.call('PUT', '/settings', { yamtrack_username: 'someone' });
      assert.equal((await s.call('GET', '/settings')).body.yamtrack_password_set, false);
    } finally { s.stop(); }
  });
  test('saving the same address with a new password keeps it; other settings leave it alone', async () => {
    const s = await start();
    try {
      await s.call('PUT', '/settings', { yamtrack_url: 'http://y.invalid', yamtrack_username: 'u', yamtrack_password: 'P' });
      await s.call('PUT', '/settings', { yamtrack_url: 'http://y.invalid', yamtrack_username: 'u' });
      await s.call('PUT', '/settings', { week_starts_on: 1 });
      assert.equal((await s.call('GET', '/settings')).body.yamtrack_password_set, true);
    } finally { s.stop(); }
  });
});

describe('ENGINE-4: one console typed several ways is one console', () => {
  test('an import keys "Xbox 360", "X360" and "xbox360" as x360, "PS4" and "PlayStation 4" as ps4', async () => {
    const s = await start();
    try {
      const csv = 'title,platform,playtime_hours,last_played\nHalo 3,Xbox 360,80,2008-01-02\nGears of War,X360,20,2007-01-02\nFable II,xbox360,30,2009-01-02\nUncharted 4,PS4,20,2016-06-01\nBloodborne,PlayStation 4,60,2015-05-01\nHades,Steam,10,2021-01-01\n';
      const r = await fetch(`${s.api}/import`, { method: 'POST', headers: { 'content-type': 'text/csv' }, body: csv });
      assert.equal(r.status, 200);
      const rows = s.inst.app.db.prepare('SELECT platform, COUNT(*) n FROM entries GROUP BY platform ORDER BY platform').all().map((x) => `${x.platform}:${x.n}`);
      assert.deepEqual(rows, ['ps4:2', 'steam:1', 'x360:3']);
    } finally { s.stop(); }
  });
  test('migration 24 rekeys copies an older import split, and their day rollups', async () => {
    const { openDb, MIGRATIONS } = await import('../src/db.js');
    const fs = await import('node:fs'); const os = await import('node:os'); const path = await import('node:path');
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mig24-')), 'v.db');
    const s = createApp({ dbFile: file, log: quiet, scheduler: false, password: '' });
    const db = s.app.db;
    await new Promise((r) => s.server.listen(0, '127.0.0.1', r));
    const r = await fetch(`http://127.0.0.1:${s.server.address().port}/api/v1/import`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify([
      { title: 'Halo 3', platform: 'Xbox 360', playtime_hours: 1, sessions: [{ started_at: '2023-11-14T22:00:00Z', minutes: 60 }] },
      { title: 'X', platform: 'PlayStation', playtime_hours: 1 }]) });
    assert.equal(r.status, 200);
    // as an older version stored them
    db.prepare("UPDATE entries SET platform = 'xbox-360' WHERE platform = 'x360'").run();
    const e = db.prepare("SELECT id FROM entries WHERE platform = 'xbox-360'").get().id;
    s.server.closeAllConnections?.();
    s.app.rebuildRollups();
    db.exec('PRAGMA user_version = 23');
    s.close();
    void openDb; void MIGRATIONS;
    const s2 = createApp({ dbFile: file, log: quiet, scheduler: false, password: '' });
    try {
      const d2 = s2.app.db;
      assert.equal(d2.prepare('SELECT platform FROM entries WHERE id = ?').get(e).platform, 'x360');
      assert.equal(d2.prepare("SELECT platform FROM entries WHERE ext_id = 'import:x'").get().platform, 'playstation');
      assert.deepEqual([...new Set(d2.prepare('SELECT platform FROM play_days WHERE entry_id = ?').all(e).map((x) => x.platform))], ['x360']);
    } finally { s2.close(); }
  });
});

describe('ENGINE-3: a CSV export restores every copy', () => {
  test('a playthrough on the same console, and a second copy, survive CSV export then import', async () => {
    const a = await start();
    let csv; let before; let rowsBefore;
    try {
      await fetch(`${a.api}/import`, { method: 'POST', headers: { 'content-type': 'text/csv' }, body: 'title,platform,playtime_hours,last_played\nHalo 3,xbox360,80,2008-01-02\n' });
      const g = a.inst.app.db.prepare("SELECT id FROM games WHERE title = 'Halo 3'").get().id;
      const p = await a.call('POST', `/games/${g}/playthroughs`, { platform: 'Xbox 360', year: 2008, minutes: 900, separate: true });
      assert.ok(p.status < 300, JSON.stringify(p.body));
      before = (await a.call('GET', '/stats/lifetime')).body.total_minutes;
      rowsBefore = a.inst.app.db.prepare('SELECT platform, playtime_min FROM entries ORDER BY platform, playtime_min').all().map((x) => `${x.platform}:${x.playtime_min}`);
      csv = await (await fetch(`${a.api}/export?format=csv`)).text();
    } finally { a.stop(); }
    assert.equal(before, 5700);
    const b = await start();
    try {
      const r = await fetch(`${b.api}/import`, { method: 'POST', headers: { 'content-type': 'text/csv' }, body: csv });
      assert.equal(r.status, 200);
      assert.equal((await b.call('GET', '/stats/lifetime')).body.total_minutes, before);
      assert.deepEqual(b.inst.app.db.prepare('SELECT platform, playtime_min FROM entries ORDER BY platform, playtime_min').all().map((x) => `${x.platform}:${x.playtime_min}`), rowsBefore);
      const pt = b.inst.app.db.prepare("SELECT ext_id FROM entries WHERE ext_id LIKE 'playthrough:%'").get();
      assert.ok(pt, 'the playthrough comes back as a playthrough');
    } finally { b.stop(); }
  });
});

describe('WEB-2: the same sign-in twice is one account', () => {
  test('a second Steam account with the same SteamID and key is refused (409); another SteamID is fine', async () => {
    const s = await start();
    try {
      const body = (id) => ({ platform: 'steam', name: 'Steam', config: { api_key: 'ABCDEF0123456789ABCDEF0123456789', steam_id: id }, sync: false });
      assert.equal((await s.call('POST', '/accounts', body('76561198000000001'))).status, 200);
      const again = await s.call('POST', '/accounts', body(' 76561198000000001 '));
      assert.equal(again.status, 409);
      assert.match(JSON.stringify(again.body), /already connected/);
      assert.equal((await s.call('POST', '/accounts', body('76561198000000002'))).status, 200);
    } finally { s.stop(); }
  });
});

describe('IOS-3: copies the iPhone sets aside for iCloud are listed and downloadable', () => {
  test('vestigo-before-icloud-* and vestigo-from-icloud-* show in Backups as icloud', async () => {
    const { listBackups, isBackupName } = await import('../src/services/backup.js');
    const fs = await import('node:fs'); const os = await import('node:os'); const path = await import('node:path');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ios3-'));
    for (const n of ['vestigo-before-icloud-2026-12-11-101500.db', 'vestigo-from-icloud-2026-12-11-101600.db', 'vestigo-2026-12-11-101700.db', 'notes.txt']) fs.writeFileSync(path.join(dir, n), 'x');
    const list = listBackups(dir);
    assert.deepEqual(list.filter((b) => b.kind === 'icloud').map((b) => b.name).sort(), ['vestigo-before-icloud-2026-12-11-101500.db', 'vestigo-from-icloud-2026-12-11-101600.db']);
    assert.equal(list.length, 3);
    assert.ok(isBackupName('vestigo-from-icloud-2026-12-11-101600.db'));
    assert.ok(!isBackupName('../vestigo-from-icloud-2026-12-11-101600.db'));
  });
});
