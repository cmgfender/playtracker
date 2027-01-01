// The helper itself (public/helper/galaxy.ps1), against a real server: on Windows with the PowerShell 5.1,
// SQLite and Task Scheduler that come with it (CI job "galaxy-helper"); elsewhere with PowerShell 7 when
// VESTIGO_PWSH names it, without the scheduled task. Skipped otherwise.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { createApp } from '../src/server.js';

const windows = process.platform === 'win32';
const shell = process.env.VESTIGO_PWSH || (windows ? 'powershell.exe' : null);
// (it sets up a scheduled task and a database where Galaxy's own would be: never on somebody's PC by surprise)
const skip = !shell || (windows && !process.env.CI) ? 'needs VESTIGO_PWSH, or Windows in CI' : false;
const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const ME = 46989000000000001n; const DAY = 86_400_000;
const TITLE = 'Pokémon™ “Ōkami” \\ 日本 😀';

test('set up with one line, follows along by itself, and is gone when the PC is disconnected', { skip, timeout: 300_000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'helper-'));
  const storage = windows ? path.join(process.env.ProgramData, 'GOG.com', 'Galaxy', 'storage') : dir;
  fs.mkdirSync(storage, { recursive: true });
  const file = path.join(storage, 'galaxy-2.0.db');
  if (windows) for (const end of ['', '-wal', '-shm']) fs.rmSync(file + end, { force: true }); // (the run before this one in CI)
  const galaxy = new DatabaseSync(file);
  galaxy.exec(`PRAGMA journal_mode = WAL;
    CREATE TABLE GameTimes(userId INT64 NOT NULL, releaseKey TEXT NOT NULL, minutesInGame INTEGER NOT NULL, UNIQUE(userId, releaseKey));
    CREATE TABLE LastPlayedDates(userId INT64 NOT NULL, gameReleaseKey TEXT NOT NULL, lastPlayedDate TEXT NOT NULL, UNIQUE(userId, gameReleaseKey));
    CREATE TABLE GamePieceTypes(id INTEGER PRIMARY KEY, type TEXT NOT NULL);
    CREATE TABLE GamePieces(releaseKey TEXT NOT NULL, gamePieceTypeId INTEGER NOT NULL, userId INT64, value TEXT NOT NULL, languageId INTEGER, UNIQUE(releaseKey, gamePieceTypeId, userId));
    CREATE TABLE ReleaseProperties(releaseKey TEXT UNIQUE, isDlc INTEGER);
    INSERT INTO GamePieceTypes VALUES (91, 'meta'), (99, 'title');`);
  const play = (key, title, minutes, last) => {
    galaxy.prepare('INSERT OR REPLACE INTO GameTimes VALUES (?, ?, ?)').run(ME, key, minutes);
    galaxy.prepare('INSERT OR REPLACE INTO LastPlayedDates VALUES (?, ?, ?)').run(ME, key, new Date(last).toISOString().slice(0, 19).replace('T', ' '));
    galaxy.prepare('INSERT OR REPLACE INTO GamePieces VALUES (?, 99, ?, ?, NULL)').run(key, ME, JSON.stringify({ title }));
  };
  const old = Date.now() - 90 * DAY;
  play('gog_1', TITLE, 600, old); play('gog_2', 'Inside', 90, old); play('epic_a', 'Control', 300, old); play('steam_1', 'Portal 2', 900, old);

  const app = createApp({ dbFile: ':memory:', password: 'a long password', log: quiet, scheduler: false });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`; const { db, auth } = app.app;
  const full = auth.createToken('me').token;
  const api = async (method, url, body) => (await fetch(`${base}/api/v1${url}`, { method, headers: { Authorization: `Bearer ${full}`, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) })).json();
  const data = windows ? process.env.LOCALAPPDATA : path.join(dir, 'data');
  if (!windows) fs.mkdirSync(data);
  const home = path.join(data, 'Vestigo', 'galaxy-helper'); const script = path.join(home, 'galaxy.ps1');
  const ps = (...args) => new Promise((done) => {
    const p = spawn(shell, ['-NoProfile', '-ExecutionPolicy', 'Bypass', ...args], { env: { ...process.env, NO_COLOR: '1', ...(windows ? {} : { XDG_DATA_HOME: data, DOTNET_SYSTEM_GLOBALIZATION_INVARIANT: '1' }) } });
    let out = ''; for (const s of [p.stdout, p.stderr]) s.on('data', (d) => { out += d; }); p.on('close', () => done(out.trim()));
  });
  /** One of its ten-minute looks: started by the Task Scheduler on Windows, as in real life. */
  const look = async (done) => {
    if (!windows) await ps('-File', script, '-Run');
    else await ps('-Command', "Start-ScheduledTask -TaskName 'Vestigo GOG Galaxy helper'");
    for (let i = 0; windows && i < 120 && !done(); i++) await new Promise((r) => setTimeout(r, 500));
  };
  const games = () => db.prepare('SELECT title, platform, playtime_min FROM entries ORDER BY id').all().map((x) => Object.values(x));
  try {
    for (const platform of ['gog', 'epic']) await api('POST', '/accounts', { platform, config: {} });
    const { token } = await api('POST', '/galaxy/keys', {});
    const line = (key) => `& ([scriptblock]::Create((irm '${base}/helper/galaxy.ps1'))) '${base}' '${key}'${windows ? '' : ` '${file}'`}`;
    assert.match(await ps('-Command', line('vt_nope')), /not complete/);
    assert.ok(!fs.existsSync(home), 'nothing is left behind by a line that did not work');

    const said = await ps('-Command', line(token));
    assert.match(said, /GOG: 2 played games[\s\S]*Epic: 1 played games[\s\S]*Done\./, said);
    assert.deepEqual(games(), [[TITLE, 'gog', 600], ['Inside', 'gog', 90], ['Control', 'epic', 300]]);
    assert.equal(fs.readFileSync(script, 'utf8'), fs.readFileSync(new URL('../public/helper/galaxy.ps1', import.meta.url), 'utf8'));
    if (windows) assert.ok(!fs.readFileSync(path.join(home, 'settings.json'), 'utf8').includes(token), 'the key is kept locked to this Windows user');

    play('gog_2', 'Inside', 150, Date.now() - 60_000);
    const grown = () => games().some((g) => g[0] === 'Inside' && g[2] === 150);
    await look(grown);
    assert.ok(grown(), `${JSON.stringify(games())} ${fs.readFileSync(path.join(home, 'last-run.txt'), 'utf8')}`);

    galaxy.exec('BEGIN IMMEDIATE'); play('gog_2', 'Inside', 999, Date.now());
    await ps('-File', script, '-Run');
    assert.match(fs.readFileSync(path.join(home, 'last-run.txt'), 'utf8'), /Sent\./, 'read while Galaxy is writing');
    galaxy.exec('ROLLBACK');
    assert.ok(grown());

    for (const t of await api('GET', '/tokens')) if (t.scope === 'helper') await api('DELETE', `/tokens/${t.id}`);
    await look(() => !fs.existsSync(home));
    assert.ok(!fs.existsSync(home), 'the helper took itself off');
    if (windows) assert.equal(await ps('-Command', "@(Get-ScheduledTask -TaskName 'Vestigo GOG Galaxy helper' -ErrorAction SilentlyContinue).Count"), '0');
  } finally {
    galaxy.close(); await app.close();
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* still held on Windows */ }
  }
});
