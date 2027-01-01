// The helper for Linux itself (public/helper/launchers.py), run with this computer's python3 in a home of its
// own against a real server: Heroic's and Lutris's files as those apps write them.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { createApp } from '../src/server.js';

const python = process.platform === 'linux' ? spawnSync('sh', ['-c', 'command -v python3'], { encoding: 'utf8' }).stdout.trim() : '';
const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const DAY = 86_400_000; const HOUR = 3_600_000;
const iso = (t) => new Date(t).toISOString();

describe('the helper for Heroic and Lutris', { skip: python ? false : 'needs Linux with python3', timeout: 120_000 }, () => {
  let home; let app; let base; let db; let key; let lutris; let calls;
  const put = (file, data) => { const f = path.join(home, file); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof data === 'string' ? data : JSON.stringify(data)); };
  const HEROIC = '.config/heroic'; const DECK = '.var/app/com.heroicgameslauncher.hgl/config/heroic';
  const times = (t, at = HEROIC) => put(`${at}/store/timestamp.json`, Object.fromEntries(Object.entries(t).map(([k, [totalPlayed, last, first = last - 90 * DAY]]) => [k, { firstPlayed: last ? iso(first) : '', lastPlayed: last ? iso(last) : '', totalPlayed }])));
  const env = () => ({ HOME: home, PATH: `${home}/bin:/usr/bin:/bin`, LANG: 'C', CALLS: calls });
  const run = (args, input) => new Promise((done) => {
    const p = spawn(python, args, { env: env(), cwd: home }); let out = '';
    for (const s of [p.stdout, p.stderr]) s.on('data', (d) => { out += d; });
    p.on('close', (code) => done({ code, out: out.trim() })); p.stdin.end(input ?? '');
  });
  const code = fs.readFileSync(new URL('../public/helper/launchers.py', import.meta.url), 'utf8');
  const folder = () => path.join(home, '.local/share/vestigo/launcher-helper');
  const setUp = (k = key) => run(['-', base, k], code); // (as the pasted line does)
  const look = () => run([path.join(folder(), 'launchers.py'), '--run']);
  const last = () => fs.readFileSync(path.join(folder(), 'last-run.txt'), 'utf8');
  const games = () => db.prepare('SELECT title, platform, playtime_min FROM entries ORDER BY platform, title').all().map((x) => Object.values(x));
  const api = async (method, url, body) => (await fetch(`${base}/api/v1${url}`, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) })).json();
  const old = Date.now() - 50 * DAY;

  before(async () => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'launchers-')); calls = path.join(home, 'calls.txt'); fs.writeFileSync(calls, '');
    // (a systemctl that only says what it was asked: a test never sets up a timer on the computer it runs on)
    put('bin/systemctl', '#!/bin/sh\necho "$@" >> "$CALLS"\n'); fs.chmodSync(path.join(home, 'bin/systemctl'), 0o755);
    put('bin/crontab', '#!/bin/sh\nif [ "$1" = -l ]; then cat "$HOME/tab" 2>/dev/null; else cat > "$HOME/tab"; fi\n'); fs.chmodSync(path.join(home, 'bin/crontab'), 0o755);
    app = createApp({ dbFile: ':memory:', password: '', log: quiet, scheduler: false });
    await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${app.server.address().port}`; db = app.app.db;
    for (const platform of ['gog', 'epic']) await api('POST', '/accounts', { platform, config: {} });
    key = (await api('POST', '/galaxy/keys', {})).token;
  });
  after(async () => { lutris?.close(); await app?.close(); fs.rmSync(home, { recursive: true, force: true }); });

  test('says what is missing, and leaves nothing behind', async () => {
    const none = await setUp();
    assert.equal(none.code, 1); assert.match(none.out, /Neither Heroic nor Lutris was found/);
    times({ 1: [600, old] }); put(`${HEROIC}/store_cache/gog_library.json`, { games: [{ app_name: '1', title: 'Pokémon™ “Ōkami” 日本', runner: 'gog' }, { app_name: '2', title: 'Inside', runner: 'gog' }], '__timestamp.games': 'x' });
    const bad = await setUp('vt_nope'); assert.equal(bad.code, 1); assert.match(bad.out, /not complete/);
    assert.match((await run(['-'], code)).out, /Copy the whole line/);
    assert.match((await run(['-', 'http://127.0.0.1:1', key], code)).out, /did not answer/);
    assert.ok(!fs.existsSync(folder())); assert.equal(fs.readFileSync(calls, 'utf8'), '');
  });
  test('reads Heroic and Lutris, and sends only GOG and Epic', async () => {
    times({ 1: [600, old], 2: [0, 0], amzn: [70, old], side: [80, old] });
    put(`${HEROIC}/store_cache/legendary_library.json`, { library: [{ app_name: 'Calluna', title: 'Control', runner: 'legendary' }] });
    put(`${HEROIC}/store_cache/nile_library.json`, { library: [{ app_name: 'amzn', title: 'Amazon game', runner: 'nile' }] });
    times({ Calluna: [300, old] }, DECK); put(`${DECK}/store_cache/legendary_library.json`, { library: [{ app_name: 'Calluna', title: 'Control', runner: 'legendary' }] });
    fs.mkdirSync(path.join(home, '.local/share/lutris'), { recursive: true });
    lutris = new DatabaseSync(path.join(home, '.local/share/lutris/pga.db'));
    lutris.exec(`CREATE TABLE games (id INTEGER PRIMARY KEY, name TEXT, slug TEXT, runner TEXT, playtime REAL, lastplayed INTEGER, service TEXT, service_id TEXT);
      INSERT INTO games(name, playtime, lastplayed, service, service_id) VALUES ('Fez', 1.5, ${Math.round(old / 1000)}, 'gog', '3'), ('Control', 0.5, ${Math.round(old / 1000)}, 'egs', 'Calluna'), ('Portal 2', 9, 1, 'steam', '620'), ('Own', 9, 1, NULL, NULL), ('Unplayed', 0, NULL, 'gog', '4')`);
    const r = await setUp();
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /from Heroic and Lutris[\s\S]*GOG: 2 played games\s+Epic: 1 played games[\s\S]*Done\./);
    assert.deepEqual(games(), [['Control', 'epic', 330], ['Fez', 'gog', 90], ['Pokémon™ “Ōkami” 日本', 'gog', 600]]);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM sessions WHERE kind = 'play'").get().n, 0, 'history, not play today');
    assert.match(db.prepare("SELECT name FROM api_tokens WHERE scope = 'helper'").get().name, /^Heroic and Lutris on ./);
    assert.equal(fs.statSync(path.join(folder(), 'settings.json')).mode & 0o777, 0o600, 'only this user reads the key');
    assert.equal(fs.readFileSync(path.join(folder(), 'launchers.py'), 'utf8'), code);
    assert.match(fs.readFileSync(calls, 'utf8'), /--user enable --now vestigo-launchers\.timer/);
    assert.match(fs.readFileSync(path.join(home, '.config/systemd/user/vestigo-launchers.service'), 'utf8'), /^ExecStart="\/.*python3.*" ".*launchers\.py" --run$/m);
  });
  test('follows along; a damaged file, a locked database or a server that is down changes nothing', async () => {
    await look(); assert.match(last(), /Sent\./);
    lutris.exec(`BEGIN EXCLUSIVE`);
    const locked = look(); await new Promise((r) => setTimeout(r, 300)); lutris.exec('ROLLBACK'); await locked;
    assert.match(last(), /Sent\./, 'waits for Lutris to finish writing');
    put(`${HEROIC}/store/timestamp.json`, '{ "1": {'); await look();
    assert.equal(games().reduce((a, g) => a + g[2], 0), 1020);
    times({ 1: [660, Date.now() - 30_000] }); await look();
    assert.equal(games().find((g) => g[2] === 660)?.[1], 'gog');
  });
  test('disconnected in Vestigo, it takes itself off', async () => {
    for (const t of db.prepare("SELECT id FROM api_tokens WHERE scope = 'helper'").all()) await api('DELETE', `/tokens/${t.id}`);
    await look();
    assert.ok(!fs.existsSync(folder())); assert.deepEqual(fs.readdirSync(path.join(home, '.config/systemd/user')), []);
    assert.match(fs.readFileSync(calls, 'utf8'), /disable vestigo-launchers\.timer/);
  });
  test('without systemd it uses cron, and leaves the other lines alone', async () => {
    put('bin/systemctl', '#!/bin/sh\nexit 1\n'); put('tab', '0 5 * * * backup\n');
    key = (await api('POST', '/galaxy/keys', {})).token;
    assert.match((await setUp()).out, /Done\./); await setUp();
    const tab = fs.readFileSync(path.join(home, 'tab'), 'utf8').trim().split('\n');
    assert.equal(tab.length, 2); assert.equal(tab[0], '0 5 * * * backup'); assert.match(tab[1], /^\*\/10 \* \* \* \* ".*python3.*" ".*launchers\.py" --run # Vestigo/);
    assert.match((await run([path.join(folder(), 'launchers.py'), '--remove'])).out, /is gone/);
    assert.equal(fs.readFileSync(path.join(home, 'tab'), 'utf8'), '0 5 * * * backup\n'); assert.ok(!fs.existsSync(folder()));
  });
  test('uses only what Python has had since 3.6', () => {
    assert.ok(!/:=|removeprefix|capture_output|missing_ok|match .*:$/m.test(code));
  });
});
