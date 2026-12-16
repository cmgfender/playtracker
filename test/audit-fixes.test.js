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
  test('migration 24 rekeys copies an older import split, and their day rollups', async (t) => {
    const { openDb, MIGRATIONS } = await import('../src/db.js');
    const fs = await import('node:fs'); const os = await import('node:os'); const path = await import('node:path');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mig24-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const file = path.join(dir, 'v.db');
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
  test('vestigo-before-icloud-* and vestigo-from-icloud-* show in Backups as icloud', async (t) => {
    const { listBackups, isBackupName } = await import('../src/services/backup.js');
    const fs = await import('node:fs'); const os = await import('node:os'); const path = await import('node:path');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ios3-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    for (const n of ['vestigo-before-icloud-2026-12-11-101500.db', 'vestigo-from-icloud-2026-12-11-101600.db', 'vestigo-2026-12-11-101700.db', 'notes.txt']) fs.writeFileSync(path.join(dir, n), 'x');
    const list = listBackups(dir);
    assert.deepEqual(list.filter((b) => b.kind === 'icloud').map((b) => b.name).sort(), ['vestigo-before-icloud-2026-12-11-101500.db', 'vestigo-from-icloud-2026-12-11-101600.db']);
    assert.equal(list.length, 3);
    assert.ok(isBackupName('vestigo-from-icloud-2026-12-11-101600.db'));
    assert.ok(!isBackupName('../vestigo-from-icloud-2026-12-11-101600.db'));
  });
});

describe('moving a library between a server and iPhone', () => {
  const first = '2003-01-01T12:00:00.000Z', last = '2005-08-31T12:00:00.000Z';
  const tracked = '2020-06-12T00:00:00.000Z';
  const file = games => ({format:'playtracker-export',version:1,games});
  const past = {title:'Summer',platform:'n64',kind:'playthrough',played_on:'Nintendo 64',
    history:{start:first,end:last},tracked_from:tracked,playtime_minutes:90};

  test('preview counts a single remembered game once and recognizes a later detail change', async t => {
    const s = await start();
    t.after(s.stop);
    const rows = file([{...past, favorite:true}]);
    const preview = (await s.call('POST','/import?dry_run=true',rows)).body;
    assert.equal(preview.details_filled,1);
    assert.equal((await s.call('POST','/import',rows)).body.entries_created,1);
    const next = file([{...past,rating:8}]);
    const edit = (await s.call('POST','/import',next)).body;
    assert.deepEqual([edit.details_filled,edit.entries_updated,edit.unchanged],[1,1,0]);
    assert.equal((await s.call('POST','/import',next)).body.unchanged,1);
  });

  test('an old transfer can recover the original tracking date, protecting a local correction', async t => {
    const s = await start();
    t.after(s.stop);
    await s.call('POST','/import',file([{...past,tracked_from:null}]));
    const date = async () => (await s.call('GET','/export')).body.games[0].tracked_from;
    const before = await date();
    const incoming = file([past]);
    assert.equal((await s.call('POST','/import?dry_run=true',incoming)).body.entries_updated,1);
    assert.equal(await date(),before);
    assert.equal((await s.call('POST','/import',incoming)).body.entries_updated,1);
    assert.equal(await date(),tracked);
    assert.equal((await s.call('POST','/import',incoming)).body.unchanged,1);
    for (const candidate of [first,'2015-01-01T12:00:00.000Z','2021-09-20T01:01:01.000Z']) {
      await s.call('POST','/import',file([{...past,tracked_from:candidate}]));
      assert.equal(await date(),tracked);
    }
  });

  test('do not chart stays selected for remembered games across JSON and CSV transfers', async t => {
    const s = await start();
    t.after(s.stop);
    await s.call('POST','/import',file([past]));
    const {id} = s.inst.app.db.prepare('SELECT id FROM entries').get();
    assert.equal((await s.call('PATCH','/entries/'+id+'/history',{mode:'undated'})).status,200);
    for (const path of ['/export','/export?format=csv']) {
      const other = await start();
      t.after(other.stop);
      const out = (await s.call('GET',path)).body;
      const transfer = async () => typeof out === 'string'
        ? (await fetch(other.api+'/import',{method:'POST',headers:{'Content-Type':'text/csv'},body:out})).json()
        : (await other.call('POST','/import',out)).body;
      const result = await transfer();
      assert.equal(result.entries_created,1);
      const [g] = (await other.call('GET','/export')).body.games;
      assert.equal(g.history.mode,'undated',path);
      assert.deepEqual([g.history.start,g.history.end,g.playtime_minutes],[first,last,90]);
      const db = other.inst.app.db;
      assert.equal(db.prepare("SELECT count(*) n FROM sessions WHERE kind='estimate'").get().n,0);
      assert.equal((await transfer()).unchanged,1);
    }
  });

  test('first import keeps dates for zero hours and fully logged play, and repeat changes nothing', async t => {
    const s = await start();
    t.after(s.stop);
    const rows = file([
      {title:'Collection',platform:'steam',playtime_minutes:0,date_added:first},
      {title:'Unclocked',platform:'xbox',playtime_minutes:0,first_played:first},
      {title:'Logged',platform:'manual',playtime_minutes:30,first_played:first,date_added:first,
        sessions:[{started_at:last,minutes:30}]},
    ]);
    const initial = await s.call('POST','/import',rows);
    assert.equal(initial.body.entries_created,3);
    const after = (await s.call('GET','/export')).body.games;
    assert.deepEqual(after.map(g=>[g.title,g.first_played,g.date_added]),[
      ['Collection',null,first],['Logged',first,first],['Unclocked',first,null]]);
    const repeat = await s.call('POST','/import',rows);
    assert.equal(repeat.body.entries_updated,0);
    assert.equal(repeat.body.unchanged,3);
    assert.equal((await s.call('GET','/stats/lifetime')).body.total_minutes,30);
  });

  test('a remembered game keeps its original tracking boundary, visibility and merge choice', async t => {
    const s = await start();
    t.after(s.stop);
    const rows = file([{...past,hidden:true,merge_locked:true}]);
    assert.equal((await s.call('POST','/import',rows)).body.entries_created,1);
    const [g] = (await s.call('GET','/export')).body.games;
    assert.deepEqual([g.tracked_from,g.hidden,g.merge_locked],[tracked,true,true]);
    assert.equal((await s.call('POST','/import',rows)).body.entries_created,0);
  });

  test('a corrected playthrough updates both dates and importing it back does not double the hours', async t => {
    const s = await start();
    t.after(s.stop);
    await s.call('POST','/import',file([past]));
    const db = s.inst.app.db;
    const {id} = db.prepare('SELECT id FROM entries').get();
    const a = '2000-01-01T12:00:00.000Z', b = '2009-11-11T12:00:00.000Z';
    const patch = await s.call('PATCH','/entries/'+id+'/history',{first_played_at:a,last_played_at:b});
    assert.equal(patch.status,200);
    const exported = (await s.call('GET','/export')).body;
    assert.equal(exported.games[0].last_played,b);
    assert.equal(db.prepare('SELECT first_played_at FROM entries').get().first_played_at,Date.parse(a));
    assert.equal((await s.call('POST','/import',exported)).body.entries_created,0);
    assert.equal((await s.call('GET','/stats/lifetime')).body.total_minutes,90);
  });

  test('same-length playthroughs with different end dates keep both copies, exactly once', async t => {
    const s = await start();
    t.after(s.stop);
    const rows = file([{...past,history:{end:last}},{...past,copy:2,history:{end:first}}]);
    assert.equal((await s.call('POST','/import',rows)).body.entries_created,2);
    assert.equal((await s.call('POST','/import',rows)).body.entries_created,0);
    assert.equal((await s.call('GET','/stats/lifetime')).body.total_minutes,180);
  });
});

test('library filters count undated time, play dates and unlocks without inventing minutes', async t => {
  const s = await start();
  t.after(s.stop);
  const when = '2021-05-01T18:00:00Z';
  await s.call('POST','/import',{format:'playtracker-export',games:[
    {title:'Time',platform:'pc',playtime_minutes:120},
    {title:'Date',platform:'xbox',last_played:when},
    {title:'First',platform:'ps3',first_played:when},
    {title:'Unlock',platform:'ps3',achievements:[{id:'1',name:'Finish',unlocked:true}]},
    {title:'Memory',kind:'playthrough',platform:'n64',playtime_minutes:0},
    {title:'Beaten',platform:'manual',status:'beaten'},
    {title:'Owned',platform:'ps3',date_added:when,achievements:[{id:'2',name:'Finish',unlocked:false}]},
    {title:'Finished',platform:'xbox',completed_on:'2020-02-01',playtime_minutes:50,excluded:true},
    {title:'Excluded',platform:'xbox',last_played:when,playtime_minutes:70,excluded:true},
  ]});
  const query = async value => (await s.call('GET','/games?sort=title&played='+value)).body;
  const yes = await query(true), no = await query(false);
  assert.equal(yes.total,(await s.call('GET','/stats/lifetime')).body.games_played);
  assert.deepEqual(yes.items.map(g=>g.title),['Beaten','Date','Finished','First','Memory','Time','Unlock']);
  assert.deepEqual(no.items.map(g=>g.title),['Excluded','Owned']);
  assert.equal(yes.total_minutes,120);
  assert.equal(no.total_minutes,0);
  for (const row of [...yes.items,...no.items]) {
    assert.equal(row.played,yes.items.includes(row),row.title);
    const game = (await s.call('GET','/games/'+row.id)).body;
    assert.equal(game.played,row.played,row.title);
  }
});
