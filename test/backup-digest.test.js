// Automatic backups (schedule, pruning, the copy before a schema upgrade, the API) and the weekly
// summary (numbers, text, when it is due, sending it once). Times are local wall-clock times, so
// the file passes in any timezone.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';
import { createApp } from '../src/server.js';
import { SCHEMA_VERSION } from '../src/db.js';
import { Backups, backupBeforeUpgrade, listBackups, snapshotAsync, isBackupName } from '../src/services/backup.js';
import { weeklySummary, summaryText, summaryDue, WeeklySummary } from '../src/services/digest.js';
import { flushRollups } from '../src/services/rollup.js';
import { httpError, readableBody } from '../src/providers/http.js';
import { openBackup } from './helpers/backup.js';

const MIN = 60_000;
const local = (y, mo, d, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi).getTime();
const quiet = { info() {}, warn() {}, error() {}, debug() {} };
// Clean up this file’s fixtures even when a test assertion fails.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vg-backup-digest-'));
after(() => fs.rmSync(root, { recursive: true, force: true }));
const tmpDir = (name = 'backup') => fs.mkdtempSync(path.join(root, name + '-'));

function app(dir = tmpDir()) {
  const { app: a, close } = createApp({ dbFile: path.join(dir, 'vestigo.db'), password: '', scheduler: false, log: quiet });
  return { a, close, dir };
}

describe('backups', () => {
  test('a backup is a complete, readable copy; the oldest beyond backup_keep are removed', () => {
    const { a, close, dir } = app();
    try {
      a.db.prepare("INSERT INTO games(title, norm_title, created_at, updated_at) VALUES ('Hades', 'hades', 0, 0)").run();
      a.settings.set({ backup_keep: 2 });
      const made = [];
      for (let i = 0; i < 3; i++) {
        const r = a.backups.run();
        made.push(r.name);
        // distinct names and mtimes: the next backup is "later"
        const f = path.join(dir, 'backups', r.name);
        fs.utimesSync(f, new Date(Date.now() - (3 - i) * 3600e3), new Date(Date.now() - (3 - i) * 3600e3));
        if (i < 2) fs.renameSync(f, path.join(dir, 'backups', r.name.replace(/\d{6}\.db$/, `00000${i}.db`)));
      }
      const kept = listBackups(path.join(dir, 'backups'));
      assert.equal(kept.length, 2);
      const copy = new DatabaseSync(path.join(dir, 'backups', kept[0].name), { readOnly: true });
      assert.equal(copy.prepare('SELECT title FROM games').get().title, 'Hades');
      copy.close();
      assert.ok(!fs.readdirSync(path.join(dir, 'backups')).some((f) => f.endsWith('.partial')));
    } finally { close(); }
  });

  test('pruning never touches files it did not name', () => {
    const { a, close, dir } = app();
    try {
      a.settings.set({ backup_keep: 1 });
      fs.mkdirSync(path.join(dir, 'backups'), { recursive: true });
      for (const f of ['my-copy.db', 'vestigo.db', 'vestigo-2020-01-01.db', 'notes.txt']) fs.writeFileSync(path.join(dir, 'backups', f), 'x');
      a.backups.run(); a.backups.run();
      const names = fs.readdirSync(path.join(dir, 'backups'));
      for (const f of ['my-copy.db', 'vestigo.db', 'vestigo-2020-01-01.db', 'notes.txt']) assert.ok(names.includes(f), f);
      assert.equal(names.filter((n) => /^vestigo-\d{4}-\d\d-\d\d-\d{6}(?:_\d{6})?\.db$/.test(n)).length, 1);
    } finally { close(); }
  });

  test('schedule: due at once without a backup, then at backup_time the next day; off and weekly', () => {
    const { a, close } = app();
    try {
      const now = Date.now();
      assert.ok(a.backups.nextAt(now) <= now, 'first backup due right away');
      a.backups.run();
      const next = new Date(a.backups.nextAt(now));
      assert.equal(`${next.getHours()}:${next.getMinutes()}`, '3:30');
      assert.ok(next.getTime() > now && next.getTime() - now <= 25 * 3600e3);
      a.settings.set({ backup_mode: 'weekly' });
      assert.ok(a.backups.nextAt(now) - now > 12 * 3600e3);
      assert.equal(new Date(a.backups.nextAt(now)).getDay(), a.settings.get('week_starts_on'));
      a.settings.set({ backup_mode: 'off' });
      assert.equal(a.backups.nextAt(now), null);
      assert.equal(a.backups.status().enabled, false);
    } finally { close(); }
  });

  test('a failed backup is logged, reported and retried hours later, not every minute', () => {
    const dir = tmpDir();
    const errors = [];
    const settings = { all: () => ({ backup_mode: 'daily', backup_time: '03:30', week_starts_on: 1 }), get: () => 7 };
    fs.writeFileSync(path.join(dir, 'backups'), 'a file where the folder should be');
    const db = new DatabaseSync(':memory:');
    const b = new Backups({ db, dbFile: path.join(dir, 'missing.db'), settings, log: { ...quiet, error: (m) => errors.push(m) } });
    assert.throws(() => b.run());
    assert.equal(errors.length, 1);
    assert.ok(b.status().last_error.message);
    assert.ok(b.nextAt() - Date.now() > 5 * 3600e3);
  });

  test('an import saves a copy first, kept apart (the newest 3) from the scheduled backups; a preview saves none', async () => {
    const { a, close, dir } = app();
    try {
      a.settings.set({ backup_keep: 1 });
      a.backups.run(); // one scheduled backup, which an import must not push out
      const scheduled = listBackups(path.join(dir, 'backups')).map((b) => b.name);
      for (let i = 0; i < 4; i++) {
        const r = await a.backups.beforeImport();
        assert.match(r.name, /^vestigo-before-import-\d{4}-\d{2}-\d{2}-\d{6}\.db\.gz$/);
        const f = path.join(dir, 'backups', r.name);
        // distinct names and mtimes: each next one is later (a time no clock shows: 000001 was taken a second after midnight)
        const stamped = f.replace(/\d{6}\.db\.gz$/, `99999${i}.db.gz`);
        fs.renameSync(f, stamped);
        fs.utimesSync(stamped, new Date(Date.now() - (4 - i) * 3600e3), new Date(Date.now() - (4 - i) * 3600e3));
      }
      const kept = listBackups(path.join(dir, 'backups'));
      assert.deepEqual(kept.filter((b) => b.kind === 'before-import').length, 3, 'the newest 3 copies before an import');
      assert.deepEqual(kept.filter((b) => b.kind === 'scheduled').map((b) => b.name), scheduled, 'the scheduled one stays');
    } finally { close(); }
  });

  test('the GameTrack import route: a preview saves no copy, an import saves one first and names it', async () => {
    const dir = tmpDir();
    const { app: a, server, close } = createApp({ dbFile: path.join(dir, 'vestigo.db'), password: '', scheduler: false, log: quiet });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${server.address().port}/api/v1/import/gametrack`;
    // a stored (uncompressed) ZIP with one games.csv
    const body = Buffer.from('uuid,title,hours_played,owned_platform\nA,Gone Home,2,PC\n');
    const name = Buffer.from('games.csv');
    const crc = (buf) => { let c = ~0; for (const x of buf) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c >>> 0; };
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt32LE(crc(body), 14); lh.writeUInt32LE(body.length, 18); lh.writeUInt32LE(body.length, 22); lh.writeUInt16LE(name.length, 26);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 6); ch.writeUInt32LE(crc(body), 16); ch.writeUInt32LE(body.length, 20); ch.writeUInt32LE(body.length, 24); ch.writeUInt16LE(name.length, 28);
    const cdOff = 30 + name.length + body.length;
    const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10); end.writeUInt32LE(46 + name.length, 12); end.writeUInt32LE(cdOff, 16);
    const zipped = Buffer.concat([lh, name, body, ch, name, end]);
    const post = async (q) => { const r = await fetch(url + q, { method: 'POST', headers: { 'Content-Type': 'application/zip' }, body: zipped }); return { status: r.status, json: await r.json() }; };
    try {
      const p = await post('?dry_run=true');
      assert.equal(p.status, 200, JSON.stringify(p.json));
      assert.equal(p.json.dry_run, true);
      assert.equal(p.json.backup, undefined);
      assert.deepEqual(listBackups(path.join(dir, 'backups')), [], 'a preview saves no copy');
      const r = await post('');
      assert.equal(r.status, 200, JSON.stringify(r.json));
      assert.match(r.json.backup, /^vestigo-before-import-/);
      assert.deepEqual(listBackups(path.join(dir, 'backups')).map((b) => [b.name, b.kind]), [[r.json.backup, 'before-import']]);
      const copy = openBackup(path.join(dir, 'backups', r.json.backup));
      assert.equal(copy.prepare("SELECT COUNT(*) n FROM games WHERE title = 'Gone Home'").get().n, 0, 'the copy is from before the import');
      copy.close();
      assert.equal(a.db.prepare("SELECT COUNT(*) n FROM games WHERE title = 'Gone Home'").get().n, 1);
      // the copy can be downloaded like any kept backup
      const dl = await fetch(`http://127.0.0.1:${server.address().port}/api/v1/backups/${r.json.backup}`);
      assert.equal(dl.status, 200);
      await dl.arrayBuffer();
    } finally { close(); }
  });

  test('an in-memory database has no backups', () => {
    const { app: a, close } = createApp({ dbFile: ':memory:', password: '', scheduler: false, log: quiet });
    try {
      assert.equal(a.backups.nextAt(), null);
      assert.throws(() => a.backups.run(), /in memory/);
    } finally { close(); }
  });

  test('a database on an older schema is copied before the update migrates it', () => {
    const dir = tmpDir();
    const file = path.join(dir, 'playtracker.db');
    const old = new DatabaseSync(file);
    old.exec('CREATE TABLE games(id INTEGER PRIMARY KEY, title TEXT); INSERT INTO games(title) VALUES (\'Celeste\'); PRAGMA user_version = 3;');
    old.close();
    const logs = [];
    const name = backupBeforeUpgrade(file, SCHEMA_VERSION, { ...quiet, info: (m) => logs.push(m) });
    assert.match(name, new RegExp(`^vestigo-before-v${SCHEMA_VERSION}-`));
    const copy = new DatabaseSync(path.join(dir, 'backups', name), { readOnly: true });
    assert.equal(copy.prepare('PRAGMA user_version').get().user_version, 3);
    assert.equal(copy.prepare('SELECT title FROM games').get().title, 'Celeste');
    copy.close();
    assert.match(logs[0], /schema 3 → /);
    // already current, or no database at all: nothing copied
    assert.equal(backupBeforeUpgrade(file, 3, quiet), null);
    assert.equal(backupBeforeUpgrade(path.join(dir, 'none.db'), SCHEMA_VERSION, quiet), null);
  });

  test('API: list, back up now, download, delete; diagnostics show the last backup', async () => {
    const dir = tmpDir();
    const { server, app: a, close } = createApp({ dbFile: path.join(dir, 'vestigo.db'), password: '', scheduler: false, log: quiet });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${server.address().port}/api/v1`;
    const call = (method, p) => fetch(base + p, { method });
    try {
      const made = await (await call('POST', '/backups')).json();
      assert.match(made.name, /^vestigo-/);
      const list = await (await call('GET', '/backups')).json();
      assert.equal(list.count, 1);
      assert.equal(list.files[0].name, made.name);
      const got = await call('GET', `/backups/${made.name}`);
      assert.equal(got.status, 200);
      assert.equal(Buffer.from(await got.arrayBuffer()).subarray(0, 15).toString(), 'SQLite format 3');
      assert.equal((await call('GET', '/backups/..%2Fvestigo.db')).status, 404);
      assert.equal((await call('GET', '/backups/vestigo.db')).status, 404);
      const sys = await (await call('GET', '/system')).json();
      assert.equal(sys.backups.last.name, made.name);
      assert.equal(sys.backups.files, undefined);
      assert.equal(sys.backups.kept, 1, 'every file kept, as Settings counts them');
      assert.equal((await call('DELETE', `/backups/${made.name}`)).status, 200);
      assert.equal(fs.readdirSync(path.join(dir, 'backups')).length, 0);
      assert.equal(a.backups.status().count, 0);
      const week = await (await call('GET', '/summary/week')).json();
      assert.equal(week.minutes, 0);
      assert.match(week.text, /^Vestigo · your week/);
      assert.equal((await call('GET', '/summary/week?weeks_ago=-1')).status, 400);
      assert.equal((await call('POST', '/summary/week/send')).status, 400, 'no webhook set');
    } finally { close(); }
  });

  test('settings: backup_mode, backup_time and backup_keep are validated', async () => {
    const { validateSettings } = await import('../src/services/settings.js');
    assert.deepEqual(validateSettings({ backup_mode: 'weekly', backup_time: '02:15', backup_keep: 14 }).errors, []);
    assert.equal(validateSettings({ backup_mode: 'hourly' }).errors.length, 1);
    assert.equal(validateSettings({ backup_time: '25:00' }).errors.length, 1);
    assert.equal(validateSettings({ backup_keep: 0 }).errors.length, 1);
    assert.equal(validateSettings({ weekly_summary_time: '9am' }).errors.length, 1);
  });
});

describe('weekly summary', () => {
  // Wednesday 2026-03-18 15:00; weeks start on Monday, so last week is Mar 9 – 15
  const NOW = local(2026, 3, 18, 15);

  function library(db) {
    const game = (title) => Number(db.prepare('INSERT INTO games(title, norm_title, created_at, updated_at) VALUES (?, ?, 0, 0)').run(title, title.toLowerCase()).lastInsertRowid);
    const entry = (g, platform = 'steam') => Number(db.prepare("INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, first_seen_at) VALUES (NULL, ?, ?, ?, 'x', 0, 0)").run(g, platform, `x${g}${platform}`).lastInsertRowid);
    const ins = db.prepare("INSERT INTO sessions(entry_id, source, kind, minutes, window_start, window_end, started_at, ended_at, created_at) VALUES (?, 'manual', ?, ?, ?, ?, ?, ?, ?)");
    const play = (e, start, minutes, kind = 'play') => { ins.run(e, kind, minutes, start, start + minutes * MIN, start, start + minutes * MIN, start + minutes * MIN); db.prepare('UPDATE entries SET playtime_min = playtime_min + ? WHERE id = ?').run(minutes, e); };
    const hades = entry(game('Hades'));
    const celeste = entry(game('Celeste'), 'xbox');
    const old = entry(game('Old Favourite'));
    play(old, local(2026, 1, 5, 20), 60); // played long before: not new last week
    play(old, local(2026, 3, 3, 20), 60); // the week before last: 60 minutes
    play(old, local(2026, 3, 10, 20), 30);
    play(hades, local(2026, 3, 11, 19), 120);
    play(hades, local(2026, 3, 14, 13), 90);
    play(celeste, local(2026, 3, 14, 18), 45);
    play(hades, local(2026, 3, 9, 1), 500, 'estimate'); // estimated history never counts
    play(hades, local(2026, 3, 17, 20), 40); // this week
    const ach = db.prepare('INSERT INTO achievements(entry_id, ach_id, name, unlocked, unlocked_at, rarity, points, grade, first_seen_at, updated_at) VALUES (?, ?, ?, 1, ?, ?, ?, ?, 0, 0)');
    ach.run(hades, 'a1', 'Escaped', local(2026, 3, 14, 14), 4.2, null, null);
    ach.run(celeste, 'b1', 'Summit', local(2026, 3, 14, 19), 31, 30, null);
    ach.run(celeste, 'b2', 'Earlier', local(2026, 3, 2, 19), 1, 10, null); // the week before
    flushRollups(db);
  }

  test('last week in numbers: totals, change, top games, new games, achievements, highlights', () => {
    const { a, close } = app();
    try {
      library(a.db);
      const s = weeklySummary(a.db, { weekStartsOn: 1, now: NOW });
      assert.equal(s.week.start_day, '2026-03-09');
      assert.equal(s.week.end_day, '2026-03-15');
      assert.equal(s.week.complete, true);
      assert.equal(s.minutes, 285);
      assert.equal(s.sessions, 4);
      assert.equal(s.games_played, 3);
      assert.equal(s.days_played, 3);
      assert.equal(s.previous_minutes, 60);
      assert.equal(s.change_percent, 375);
      assert.deepEqual(s.top_games.map((g) => [g.title, g.minutes]), [['Hades', 210], ['Celeste', 45], ['Old Favourite', 30]]);
      // Hades's estimated history sits in last week too; first played ever there, so it is new
      assert.deepEqual(s.new_games.map((g) => g.title).sort(), ['Celeste', 'Hades']);
      assert.equal(s.achievements.unlocked, 2);
      assert.equal(s.achievements.points, 30);
      assert.equal(s.achievements.rarest.name, 'Escaped');
      assert.equal(s.longest_session.title, 'Hades');
      assert.equal(s.longest_session.minutes, 120);
      assert.equal(s.busiest_day.day, '2026-03-14');
      assert.equal(s.busiest_day.weekday, 'Saturday');

      const text = summaryText(s);
      assert.match(text, /^Vestigo · your week \(Mar 9 – Mar 15\)/);
      assert.match(text, /4h 45m over 3 days · 4 sessions · 3 games, 375% more than the week before/);
      assert.match(text, /1\. Hades — 3h 30m/);
      assert.match(text, /2 achievements unlocked \(30 G\) · rarest: Escaped in Hades \(4\.2%\)/);
      assert.doesNotMatch(text, /<|undefined|null|NaN/);

      const now = weeklySummary(a.db, { weeksAgo: 0, weekStartsOn: 1, now: NOW });
      assert.equal(now.minutes, 40);
      assert.equal(now.week.complete, false);
      const quietWeek = weeklySummary(a.db, { weeksAgo: 5, weekStartsOn: 1, now: NOW });
      assert.match(summaryText(quietWeek), /No tracked play this week/);
    } finally { close(); }
  });

  test('due on the first day of the week at the set time, once, and not days late', () => {
    const s = { weekly_summary: true, webhook_url: 'https://example.com/h', weekly_summary_time: '09:00', week_starts_on: 1 };
    const mon = (h) => local(2026, 3, 16, h);
    assert.equal(summaryDue(s, null, mon(8)), null);
    assert.equal(summaryDue(s, null, mon(9)), '2026-03-09');
    assert.equal(summaryDue(s, '2026-03-09', mon(10)), null);
    assert.equal(summaryDue(s, null, NOW), '2026-03-09', 'two days late still goes out');
    assert.equal(summaryDue(s, null, local(2026, 3, 20, 12)), null, 'four days late is skipped');
    assert.equal(summaryDue({ ...s, webhook_url: '' }, null, mon(9)), null);
    assert.equal(summaryDue({ ...s, weekly_summary: false }, null, mon(9)), null);
    assert.equal(summaryDue({ ...s, week_starts_on: 0 }, null, local(2026, 3, 15, 9)), '2026-03-08');
  });

  test('sent once per week; a failed send is retried with a back-off', async () => {
    const { a, close } = app();
    try {
      library(a.db);
      a.settings.set({ webhook_url: 'https://example.com/hook' });
      const sent = [];
      let fail = true;
      const w = new WeeklySummary({ db: a.db, settings: a.settings, log: quiet, send: async (url, summary, text) => { if (fail) throw new Error('webhook responded 500'); sent.push({ url, summary, text }); } });
      const mon = local(2026, 3, 16, 9, 5);
      assert.equal(await w.tick(mon), false);
      assert.equal(await w.tick(mon + 60_000), false, 'waiting out the back-off');
      fail = false;
      assert.equal(await w.tick(mon + 6 * MIN), true);
      assert.equal(await w.tick(mon + 7 * MIN), false);
      assert.equal(sent.length, 1);
      assert.equal(sent[0].summary.minutes, 285);
      assert.match(sent[0].text, /your week/);
      assert.equal(a.settings.public().weekly_summary_sent, undefined);
      // the week start changed right after a send: the overlapping week is not sent again
      a.settings.set({ week_starts_on: 0 });
      assert.equal(await w.tick(local(2026, 3, 16, 10, 0)), false, 'the Sunday week Mar 8-14 overlaps the week just sent');
      assert.equal(sent.length, 1);
      a.settings.set({ week_starts_on: 1 });
      // first run long after the slot (an update on a Wednesday): last week is marked, not sent
      a.settings.set({ weekly_summary_sent: null });
      const quietly = new WeeklySummary({ db: a.db, settings: a.settings, log: quiet, send: async () => { throw new Error('must not send'); } });
      assert.equal(await quietly.tick(local(2026, 3, 18, 15)), false);
      assert.equal(a.settings.get('weekly_summary_sent'), '2026-03-09');
    } finally { close(); }
  });
});

describe('readable platform errors', () => {
  const AKAMAI = '<HTML><HEAD>\n<TITLE>Access Denied</TITLE>\n</HEAD><BODY>\n<H1>Access Denied</H1>\n \nYou don\'t have permission to access "http://m.np.playstation.com/api" on this server.<P>\nReference #18.6c2f1002.1761605492.1a2b3c\n</BODY>\n</HTML>\n';

  test("Sony's Access Denied page reads as a temporary block, not a credentials problem", () => {
    const err = httpError('m.np.playstation.com', 403, AKAMAI, 'text/html');
    assert.equal(err.auth, false);
    assert.equal(err.blocked, true);
    assert.match(err.message, /^PlayStation Network refused the request \(403 Access Denied\)/);
    assert.doesNotMatch(err.message, /<|credentials \//);
  });

  test('API errors keep their meaning, in one short line', () => {
    const e401 = httpError('m.np.playstation.com', 401, '{"error":{"message":"Invalid token","code":2241}}', 'application/json');
    assert.equal(e401.auth, true);
    assert.equal(e401.message, 'm.np.playstation.com responded 401 (check credentials / privacy settings): Invalid token');
    const e403 = httpError('xbl.io', 403, '{"error":"Profile is private"}', 'application/json');
    assert.equal(e403.auth, true);
    assert.match(e403.message, /Profile is private$/);
    assert.equal(httpError('api.steampowered.com', 404, '', '').message, 'api.steampowered.com responded 404');
    assert.equal(readableBody('<html><body><p>Bad&nbsp;request &amp; more</p></body></html>'), 'Bad request & more');
    assert.equal(readableBody('x'.repeat(500)).length, 200);
  });
});

test('a full disk says what to do; lowering Keep makes room before the next copy, which runs without waiting hours', () => {
  const dir = tmpDir('full');
  const { app: a, close } = createApp({ dbFile: path.join(dir, 'vestigo.db'), password: '', scheduler: false, log: quiet });
  try {
    const b = a.backups;
    const first = b.run().name;
    // three kept backups from the days before
    ['2026-11-01', '2026-11-02', '2026-11-03'].forEach((d, i) => {
      const f = path.join(b.dir, `vestigo-${d}-033000.db`);
      fs.copyFileSync(path.join(b.dir, first), f);
      const t = new Date(Date.now() - (5 - i) * 86_400_000);
      fs.utimesSync(f, t, t);
    });
    fs.rmSync(path.join(b.dir, first));
    const now = Date.now();
    const err = b.failed(Object.assign(new Error('database or disk is full'), { code: 'ERR_SQLITE_ERROR' }), 'scheduled');
    assert.match(err.message, /^the disk is full.*: lower Keep \(3 kept, [\d.]+ MB\), delete older backups or free space on that disk$/);
    assert.ok(b.nextAt(now) - now > 5 * 3600e3, 'not retried every minute');
    a.settings.set({ backup_keep: 2 });
    assert.ok(b.nextAt(now) <= now, 'with Keep lowered there is room to gain: due again');
    const job = {};
    b.prepare(job);
    assert.deepEqual(job.removed.length, 1, 'the oldest goes before the copy');
    const r = b.run();
    assert.deepEqual(listBackups(b.dir).filter((x) => x.kind === 'scheduled').map((x) => x.name), [r.name, 'vestigo-2026-11-03-033000.db']);
    assert.equal(b.status().last_error, null);
  } finally { close(); }
});

test('same-second iCloud conflicts and restore safety copies are all discoverable', async t => {
  const {a,dir,close} = app();
  t.after(async () => { await close(); fs.rmSync(dir,{recursive:true,force:true}); });
  const folder = path.join(dir,'backups');
  fs.mkdirSync(folder,{recursive:true});
  for (const suffix of ['_0001','_10000','_bad']) fs.writeFileSync(path.join(folder,'vestigo-before-icloud-2026-12-11-162609'+suffix+'.db'),'x');
  assert.equal(listBackups(folder).filter(x=>x.kind==='icloud').length,2);
  const time = Date.now();
  t.mock.method(Date,'now',()=>time);
  const one = await a.backups.beforeRestore();
  const two = await a.backups.beforeRestore();
  assert.notEqual(one,two);
  assert.equal(listBackups(folder).filter(x=>x.kind==='before-restore').length,2);
  for (const name of [one,two]) {
    const copy = openBackup(path.join(folder,name));
    try { assert.equal(copy.prepare('PRAGMA quick_check').get().quick_check,'ok'); }
    finally { copy.close(); }
  }
});

for (const mode of ['run', 'runAsync', 'before-upgrade']) {
  test('same-second ' + mode + ' backups preserve both points in time and rotate separately', async t => {
    const { a, close, dir } = app();
    t.after(() => { close(); fs.rmSync(dir, { recursive:true, force:true }); });
    t.mock.method(Date, 'now', () => local(2026, 12, 20, 18, 30));
    const file = path.join(dir, 'vestigo.db');
    const save = async () => mode === 'before-upgrade'
      ? backupBeforeUpgrade(file, SCHEMA_VERSION + 1, quiet)
      : (await a.backups[mode]()).name;
    a.settings.set({ backup_keep:2 });
    a.db.exec('CREATE TABLE counter (n INTEGER); INSERT INTO counter VALUES (1)');
    const first = await save();
    a.db.exec('UPDATE counter SET n=2');
    const second = await save();
    assert.ok(first && second);
    assert.notEqual(first, second);
    const sameTime = new Date(fs.statSync(path.join(dir, 'backups', first)).mtimeMs - 10000);
    for (const name of [first, second]) {
      assert.ok(isBackupName(name));
      fs.utimesSync(path.join(dir, 'backups', name), sameTime, sameTime);
    }
    const read = name => {
      const db = openBackup(path.join(dir, 'backups', name));
      try { return db.prepare('SELECT n FROM counter').get().n; } finally { db.close(); }
    };
    assert.equal(read(first), 1);
    assert.equal(read(second), 2);
    const saved = () => listBackups(path.join(dir, 'backups')).map(x => x.name);
    assert.deepEqual(saved(), [second, first]);
    if (mode !== 'before-upgrade') {
      a.db.exec('UPDATE counter SET n=3');
      const third = await save();
      assert.deepEqual(saved(), [third, second]);
      assert.equal(read(second), 2);
      assert.equal(read(third), 3);
    }
  });
}

for (const links of [true, false]) {
  test('backup publication refuses a destination taken while the worker runs, links=' + links, async t => {
    const { a, close, dir } = app();
    t.after(() => { close(); fs.rmSync(dir, { recursive:true, force:true }); });
    if (!links) t.mock.method(fs, 'linkSync', () => { throw Object.assign(new Error('No links'), {code:'ENOTSUP'}); });
    const first = await a.backups.runAsync();
    const dest = path.join(dir, 'backups', first.name);
    const bytes = fs.readFileSync(dest);
    a.db.exec('CREATE TABLE later (n INTEGER)');
    await assert.rejects(snapshotAsync({ dbFile: path.join(dir, 'vestigo.db'), dest }), /exist/i);
    assert.deepEqual(fs.readFileSync(dest), bytes);
    assert.deepEqual(fs.readdirSync(path.dirname(dest)), [first.name]);
  });
}

test('rotation keeps the just-completed backup when an older file has a future timestamp', async t => {
  const { a, close, dir } = app();
  t.after(() => { close(); fs.rmSync(dir, { recursive:true, force:true }); });
  a.settings.set({ backup_keep: 1 });
  const old = a.backups.run();
  const future = new Date(Date.now() + 3600000);
  fs.utimesSync(path.join(dir, 'backups', old.name), future, future);
  const fresh = await a.backups.runAsync();
  assert.notEqual(fresh.name, old.name);
  assert.deepEqual(fresh.removed, [old.name]);
  assert.deepEqual(listBackups(path.join(dir, 'backups')).map(b => b.name), [fresh.name]);
});

test('a backup copied from a future clock cannot postpone scheduled protection or displace newer recovery points', t => {
  const {a, close, dir} = app();
  t.after(() => { close(); fs.rmSync(dir, {recursive:true, force:true}); });
  a.settings.set({backup_mode:'daily', backup_time:'03:30', backup_keep:2});
  const old = a.backups.run();
  const future = new Date(Date.now() + 365 * 86400e3);
  fs.utimesSync(path.join(dir, 'backups', old.name), future, future);
  const now = Date.now();
  assert.equal(a.backups.nextAt(now), now);
  const first = a.backups.run();
  assert.equal(a.backups.status().last.name, first.name);
  assert.ok(a.backups.nextAt() <= now + 26 * 3600e3);
  const next = a.backups.run();
  assert.deepEqual(next.removed, [old.name]);
  assert.deepEqual(new Set(a.backups.status().files.map(f => f.name)), new Set([first.name, next.name]));
});

for (const action of ['download','preview','delete']) test('a stale '+action+' cannot use a replacement backup with the same name, size and timestamp', async t => {
  const dir = tmpDir();
  const {server, app: a, close} = createApp({dbFile:path.join(dir, 'vestigo.db'), password:'', scheduler:false, log:quiet});
  t.after(async () => { await close(); fs.rmSync(dir,{recursive:true, force:true}); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const api = 'http://127.0.0.1:' + server.address().port + '/api/v1/backups';
  const {name} = a.backups.run();
  const file = path.join(dir, 'backups', name);
  const at = new Date(1700000000000);
  fs.utimesSync(file, at, at);
  const list = async () => (await (await fetch(api)).json()).files;
  const [old] = await list();
  fs.renameSync(file, file + '.previous');
  fs.copyFileSync(file + '.previous', file);
  fs.utimesSync(file, at, at);
  const [fresh] = await list();
  const request = b => {
    const url = api + '/' + b.name;
    const guard = 'if_version=' + (action === 'delete' ? b.version : b.read_version);
    if (action === 'preview') return fetch(url + '/restore?dry_run=true&' + guard, {method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});
    return fetch(url + '?' + guard,{method:action === 'download' ? 'GET' : 'DELETE'});
  };
  assert.equal(old.at, fresh.at);
  assert.equal(old.bytes, fresh.bytes);
  assert.equal((await request(old)).status, 409);
  assert.ok(fs.existsSync(file));
  const res = await request(fresh);
  assert.equal(res.status, 200);
  if (action === 'download') assert.deepEqual(Buffer.from(await res.arrayBuffer()),fs.readFileSync(file));
  if (action === 'preview') assert.ok((await res.json()).token);
  assert.equal(fs.existsSync(file),action !== 'delete');
});

test('a clock rollback after a failed backup still permits retry', async t => {
  const {a, close, dir} = app();
  t.after(async () => { await close(); fs.rmSync(dir,{recursive:true, force:true}); });
  const now = Date.now();
  a.backups.lastError = {at:now + 365 * 86400e3, message:'Old machine time'};
  assert.equal(a.backups.nextAt(now), now);
  a.backups.lastError.at = now;
  assert.equal(a.backups.nextAt(now), now + 6 * 3600e3);
});

test('a fast backup disk does not trigger repeated copies every minute', async t => {
  const {a, close, dir} = app();
  t.after(async () => { await close(); fs.rmSync(dir,{recursive:true, force:true}); });
  const now = Date.now();
  const saved = a.backups.run();
  const fast = new Date(now + 3 * 86400e3);
  fs.utimesSync(path.join(dir,'backups',saved.name), fast, fast);
  a.backups.saved({name:saved.name, t0:now}, saved.bytes, 'schedule');
  assert.equal(a.backups.status().last.name, saved.name);
  assert.ok(a.backups.nextAt(now) > now);
  assert.ok(a.backups.nextAt(now) < now + 26 * 3600e3);
});

test('nor does a slow one, a day or years behind', async t => {
  const {a, close, dir} = app();
  t.after(async () => { await close(); fs.rmSync(dir,{recursive:true, force:true}); });
  const now = Date.now();
  for (const behind of [2 * 86400e3, 20 * 365 * 86400e3]) {
    const saved = a.backups.run();
    const slow = new Date(now - behind);
    fs.utimesSync(path.join(dir,'backups',saved.name), slow, slow);
    a.backups.saved({name:saved.name, t0:now}, saved.bytes, 'schedule');
    assert.ok(a.backups.nextAt(now) > now, `${behind / 86400e3} days`);
    assert.ok(a.backups.nextAt(now + 26 * 3600e3) <= now + 26 * 3600e3, 'the next day it is due again');
  }
});

describe('compressed backups', () => {
  const served = async (t) => {
    const dir = tmpDir();
    const { server, app: a, close } = createApp({ dbFile: path.join(dir, 'vestigo.db'), password: '', scheduler: false, log: quiet });
    t.after(async () => { await close(); fs.rmSync(dir, { recursive: true, force: true }); });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const folder = path.join(dir, 'backups');
    const at = `http://127.0.0.1:${server.address().port}/api/v1`;
    const post = async (route, body = {}) => {
      const r = await fetch(at + route, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      return { status: r.status, json: await r.json() };
    };
    const titles = () => a.db.prepare('SELECT title FROM games ORDER BY title').all().map((g) => g.title);
    for (let i = 0; i < 300; i++) a.db.prepare('INSERT INTO games(title, norm_title, created_at, updated_at) VALUES (?, ?, 0, 0)').run(`Game ${i}`, `game ${i}`);
    return { dir, folder, a, at, post, titles };
  };

  test('a backup is kept compressed, and holds exactly what an uncompressed one does', async (t) => {
    const { folder, a, at } = await served(t);
    const plain = a.backups.run();
    const packed = await a.backups.runAsync();
    assert.match(packed.name, /\.db\.gz$/);
    assert.ok(packed.bytes < plain.bytes / 2, `${packed.bytes} of ${plain.bytes} bytes`);
    assert.equal(packed.bytes, fs.statSync(path.join(folder, packed.name)).size);
    const inside = zlib.gunzipSync(fs.readFileSync(path.join(folder, packed.name)));
    assert.deepEqual(inside, fs.readFileSync(path.join(folder, plain.name)));
    // downloaded, it is the .db a restore by hand wants, whatever the client accepts
    for (const accept of ['gzip', 'identity']) {
      const r = await fetch(`${at}/backups/${packed.name}`, { headers: { 'Accept-Encoding': accept } });
      assert.equal(r.status, 200);
      assert.equal(r.headers.get('content-encoding'), null);
      assert.match(r.headers.get('content-disposition'), /filename="vestigo-[\d-]+(?:_\d+)?\.db"/);
      assert.deepEqual(Buffer.from(await r.arrayBuffer()), inside);
    }
    assert.ok(!fs.readdirSync(folder).some((f) => f.endsWith('.partial')));
  });

  test('restoring one brings the library back, and leaves nothing unpacked behind', async (t) => {
    const { folder, a, post, titles } = await served(t);
    const before = titles();
    const { name } = await a.backups.runAsync();
    const bytes = fs.readFileSync(path.join(folder, name));
    a.db.exec("DELETE FROM games WHERE title LIKE 'Game 1%'; UPDATE games SET title = 'Changed' WHERE title = 'Game 2'");
    const seen = await post(`/backups/${name}/restore?dry_run=true`);
    assert.equal(seen.status, 200, JSON.stringify(seen.json));
    assert.notDeepEqual(titles(), before, 'a preview changes nothing');
    // two confirmations at once: one restores, the other is told to look again
    const both = await Promise.all([1, 2].map(() => post(`/backups/${name}/restore`, { token: seen.json.token })));
    assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
    assert.deepEqual(titles(), before);
    assert.deepEqual(fs.readFileSync(path.join(folder, name)), bytes);
    const kept = fs.readdirSync(folder);
    assert.ok(!kept.some((f) => f.endsWith('.partial')), kept.join());
    // the copy of just before is compressed too, and undoes the restore
    const { safety } = both.find((r) => r.status === 200).json;
    assert.match(safety, /^vestigo-before-restore-.*\.db\.gz$/);
    const undo = await post(`/backups/${safety}/restore?dry_run=true`);
    assert.equal((await post(`/backups/${safety}/restore`, { token: undo.json.token })).status, 200);
    assert.ok(titles().includes('Changed') && titles().length < before.length);
  });

  test('a damaged or cut-off one is refused, with the library as it was', async (t) => {
    const { folder, a, at, post, titles } = await served(t);
    const before = titles();
    const { name } = await a.backups.runAsync();
    const good = fs.readFileSync(path.join(folder, name));
    const flipped = Buffer.from(good); flipped[good.length >> 1] ^= 0xff;
    for (const bytes of [flipped, good.subarray(0, good.length >> 1), Buffer.from('not gzip'), Buffer.alloc(0)]) {
      fs.writeFileSync(path.join(folder, name), bytes);
      const r = await post(`/backups/${name}/restore?dry_run=true`);
      assert.equal(r.status, 409, JSON.stringify(r.json));
      assert.match(r.json.error, /library is unchanged/);
      // a download of it breaks off instead of passing for a whole file
      if (bytes.length) await assert.rejects(fetch(`${at}/backups/${name}`).then((d) => d.arrayBuffer()));
    }
    assert.deepEqual(titles(), before);
    assert.deepEqual(fs.readdirSync(folder), [name]);
  });

  test('kept, counted and pruned together with the uncompressed ones of before', async (t) => {
    const { folder, a } = await served(t);
    a.settings.set({ backup_keep: 2 });
    fs.mkdirSync(folder, { recursive: true });
    const old = ['vestigo-2026-01-01-033000.db', 'vestigo-2026-01-02-033000.db'];
    old.forEach((n, i) => { fs.writeFileSync(path.join(folder, n), 'x'); fs.utimesSync(path.join(folder, n), 1000 + i, 1000 + i); });
    const made = await a.backups.runAsync();
    assert.deepEqual(made.removed, [old[0]]);
    assert.deepEqual(listBackups(folder).map((b) => [b.name, b.kind]), [[made.name, 'scheduled'], [old[1], 'scheduled']]);
    // the copies before an upgrade stay plain, and one never written to its end is swept away
    assert.match(backupBeforeUpgrade(a.dbFile, SCHEMA_VERSION + 1, quiet), /^vestigo-before-v\d+-.*\.db$/);
    const cut = path.join(folder, `${made.name}.0f0e0d0c-1111-2222-3333-444455556666.partial`);
    fs.writeFileSync(cut, 'x'); fs.utimesSync(cut, 1000, 1000);
    await a.backups.runAsync();
    assert.ok(!fs.existsSync(cut));
  });

  test('when it cannot be compressed nothing half-made is kept, and the older backups stay', async (t) => {
    const { folder, a } = await served(t);
    const first = await a.backups.runAsync();
    t.mock.method(fs, 'linkSync', () => { throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' }); });
    await assert.rejects(a.backups.runAsync(), /disk is full/);
    assert.deepEqual(fs.readdirSync(folder), [first.name]);
  });

  test('stopped while one is being compressed, the server leaves no part of it behind', async (t) => {
    const { folder, a } = await served(t);
    const first = await a.backups.runAsync();
    a.db.exec("CREATE TABLE filler(b BLOB); WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 8000) INSERT INTO filler SELECT randomblob(4000) FROM n");
    const making = assert.rejects(a.backups.runAsync());
    while (!a.backups.partials?.[1] || !fs.existsSync(a.backups.partials[1])) await new Promise((r) => { setImmediate(r); });
    a.backups.stop();
    await making;
    assert.deepEqual(fs.readdirSync(folder), [first.name]);
  });

  test('the iPhone app keeps its copies as they were', async (t) => {
    const dir = tmpDir();
    const { app: a, close } = createApp({ dbFile: path.join(dir, 'vestigo.db'), password: '', scheduler: false, log: quiet, runtime: 'ios' });
    t.after(async () => { await close(); fs.rmSync(dir, { recursive: true, force: true }); });
    for (const name of [(await a.backups.runAsync()).name, (await a.backups.beforeImport()).name, await a.backups.beforeRestore()]) assert.match(name, /\.db$/);
  });
});

test('a compressed backup takes few turns of a busy server', async () => {
  const dir = tmpDir(); const dbFile = path.join(dir, 'big.db');
  const db = new DatabaseSync(dbFile);
  db.exec('CREATE TABLE t(b BLOB); INSERT INTO t VALUES (randomblob(4194304))');
  // every turn is taken up by someone else's request
  let turns = 0; let busy = true;
  const others = () => { turns++; const until = performance.now() + 5; while (performance.now() < until); if (busy) setImmediate(others); };
  others();
  try { await snapshotAsync({ db, dbFile, dest: path.join(dir, 'big.db.gz') }); } finally { busy = false; db.close(); }
  assert.ok(turns < 250, `${turns} turns for 4 MB`); // (in 64 KB pieces: over 500)
});
