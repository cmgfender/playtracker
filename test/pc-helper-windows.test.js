// The helper for Windows itself (public/helper/windows.ps1), against a real server and with programs that stand in
// for games: on Windows with the PowerShell 5.1, compiler, SQLite and Task Scheduler that come with it (CI job
// "pc-helper"). Skipped anywhere else, and on somebody's own PC: it sets up a task and writes registry keys.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { createApp } from '../src/server.js';
import { PC_LINE, windowsSetupCode } from '../public/pcline.js';

const skip = process.platform !== 'win32' || !process.env.CI ? 'needs Windows in CI' : false;
const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const ME = 46989000000000001n; const DAY = 86_400_000;
const TITLE = 'Pokémon™ “Ōkami” \\ 日本 😀';
const LOOK = 2; // seconds between two looks here, instead of 30: everything else it waits for shrinks with it
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (what, yes, seconds = 60) => {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(250)) { const v = await yes(); if (v) return v; }
  assert.fail(`${what}: not within ${seconds} seconds. ${said()}`);
};
let home; const said = () => { try { return ['last-run.txt', 'state.txt'].map((f) => fs.readFileSync(path.join(home, f), 'utf8')).join('\n'); } catch (e) { return e.message; } };

const run = (file, args, more = {}) => new Promise((done) => {
  const p = spawn(file, args, { windowsHide: true, ...more }); let out = '';
  for (const s of [p.stdout, p.stderr]) s.on('data', (d) => { out += d; }); p.on('close', () => done(out.trim())); p.on('error', (e) => done(e.message));
});
const ps = (line, shell = 'powershell.exe') => run(shell, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', line], { env: { ...process.env, NO_COLOR: '1' } });

describe('the helper on Windows', { skip, timeout: 900_000 }, () => {
  let app; let db; let base; let front; let api; let token; let galaxy; let root; const seen = []; const started = []; let mode = 'pass';
  const exe = () => path.join(home, 'VestigoPCGameTool.exe');
  let sums; const line = (key, folder) => PC_LINE.windows({ at: base, key, sums, folder, share: 'galaxy,pcgames,live,stores,folders' });
  const pids = async () => (await ps("(Get-Process VestigoPCGameTool -ErrorAction SilentlyContinue).Id -join ','")).split(',').filter(Boolean).map(Number);
  const stopHelper = async () => { await ps("Stop-ScheduledTask 'Vestigo PC Game Tool'"); await until('it stops', async () => !(await pids()).length); };
  // (Windows leaves a start out while it still counts the one just stopped as running)
  const startHelper = () => until('it starts', async () => { await ps("Start-ScheduledTask 'Vestigo PC Game Tool'"); await sleep(500); return (await pids()).length === 1; });
  const games = () => db.prepare('SELECT title, platform, playtime_min FROM entries ORDER BY id').all().map((x) => Object.values(x));
  const plays = (title) => db.prepare("SELECT s.started_at a, s.ended_at b, s.minutes m, s.confidence c, s.device d, e.platform p FROM sessions s JOIN entries e ON e.id = s.entry_id WHERE e.title = ? COLLATE NOCASE AND s.kind = 'play' ORDER BY s.started_at").all(title);
  const open = (title) => db.prepare('SELECT 1 FROM presence WHERE title = ? COLLATE NOCASE AND ended_at IS NULL').get(title);
  const near = (a, b, ms, what) => assert.ok(Math.abs(a - b) <= ms, `${what}: ${new Date(a).toISOString()} and ${new Date(b).toISOString()}`);
  /** Starts a stand-in. */
  const start = async (file, ...args) => { const p = spawn(file, args, { stdio: 'ignore' }); started.push(p); await sleep(300); return { p, at: Date.now() - 300, stop: async () => { p.kill(); await sleep(50); return Date.now(); } }; };
  const play = (key, title, minutes, last) => {
    galaxy.prepare('INSERT OR REPLACE INTO GameTimes VALUES (?, ?, ?)').run(ME, key, minutes);
    galaxy.prepare('INSERT OR REPLACE INTO LastPlayedDates VALUES (?, ?, ?)').run(ME, key, new Date(last).toISOString().slice(0, 19).replace('T', ' '));
    galaxy.prepare('INSERT OR REPLACE INTO GamePieces VALUES (?, 99, ?, ?, NULL)').run(key, ME, JSON.stringify({ title }));
  };
  const reg = (key, values) => Promise.all(Object.entries(values).map(([n, v]) => run('reg.exe', ['add', `HKCU\\${key}`, '/v', n, '/t', 'REG_SZ', '/d', v, '/f'])));

  before(async () => {
    home = path.join(process.env.LOCALAPPDATA, 'Vestigo', 'pc-game-tool');
    root = path.join(process.env.SystemDrive + '\\', 'VestigoTest'); fs.rmSync(root, { recursive: true, force: true });
    const storage = path.join(process.env.ProgramData, 'GOG.com', 'Galaxy', 'storage'); fs.mkdirSync(storage, { recursive: true });
    const file = path.join(storage, 'galaxy-2.0.db'); for (const end of ['', '-wal', '-shm']) fs.rmSync(file + end, { force: true });
    galaxy = new DatabaseSync(file);
    galaxy.exec(`PRAGMA journal_mode = WAL;
      CREATE TABLE GameTimes(userId INT64 NOT NULL, releaseKey TEXT NOT NULL, minutesInGame INTEGER NOT NULL, UNIQUE(userId, releaseKey));
      CREATE TABLE LastPlayedDates(userId INT64 NOT NULL, gameReleaseKey TEXT NOT NULL, lastPlayedDate TEXT NOT NULL, UNIQUE(userId, gameReleaseKey));
      CREATE TABLE GamePieceTypes(id INTEGER PRIMARY KEY, type TEXT NOT NULL);
      CREATE TABLE GamePieces(releaseKey TEXT NOT NULL, gamePieceTypeId INTEGER NOT NULL, userId INT64, value TEXT NOT NULL, languageId INTEGER, UNIQUE(releaseKey, gamePieceTypeId, userId));
      CREATE TABLE ReleaseProperties(releaseKey TEXT UNIQUE, isDlc INTEGER);
      INSERT INTO GamePieceTypes VALUES (91, 'meta'), (99, 'title');`);
    const old = Date.now() - 90 * DAY;
    play('gog_1', TITLE, 600, old); play('gog_2', 'Inside', 90, old); play('epic_a', 'Control', 300, old); play('steam_1', 'Portal 2', 900, old);

    // a program with a window, and one without
    fs.mkdirSync(root); const code = path.join(root, 'w.cs');
    fs.writeFileSync(code, 'using System; using System.Windows.Forms; class P { [STAThread] static void Main(string[] a) { if (a.Length > 0) System.Threading.Thread.Sleep(-1); Application.Run(new Form { Text = "A game" }); } }');
    const windowed = path.join(root, 'w.exe');
    const csc = await run(path.join(process.env.SystemRoot, 'Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe'), ['/nologo', '/target:winexe', '/r:System.Windows.Forms.dll', `/out:${windowed}`, code]);
    assert.ok(fs.existsSync(windowed), csc);
    const put = (...p) => { const f = path.join(root, ...p); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.copyFileSync(windowed, f); return f; };
    put('Overwatch', '_retail_', 'Overwatch.exe'); put('Overwatch', 'Overwatch Launcher.exe'); put('VALORANT', 'live', 'VALORANT.exe'); put('Inside', 'INSIDE.exe'); put('Galaxy', 'GalaxyClient.exe');
    put('Steam', 'steamapps', 'common', 'Portal 2', 'portal2.exe'); put('My Games', 'Hades v1.38 [GOG]', 'x64', 'Hades.exe'); put('Editor', 'editor.exe');
    put('XboxGames', 'Halo', 'Content', 'halo.exe'); put('XboxGames', 'Halo', 'Content', 'gamelaunchhelper.exe'); const gacha = put('Some Launcher', 'Star Game', 'bin', 'x64', 'sg.exe'); put('jre', 'javaw.exe');
    fs.writeFileSync(path.join(root, 'XboxGames', 'Halo', 'Content', 'MicrosoftGame.config'), '<?xml version="1.0"?><Game configVersion="1"><Identity Name="x"/><TitleId>69F7C180</TitleId><ShellVisuals DefaultDisplayName="Halo &amp; Friends"/></Game>');
    fs.writeFileSync(path.join(root, 'Steam', 'steamapps', 'appmanifest_620.acf'), '"AppState"\n{\n\t"appid"\t\t"620"\n\t"name"\t\t"Portal 2"\n\t"installdir"\t\t"Portal 2"\n}\n');
    await reg('System\\GameConfigStore\\Children\\00000000-0000-0000-0000-000000000001', { MatchedExeFullPath: gacha });
    await run('reg.exe', ['add', 'HKCU\\Software\\Valve\\Steam\\ActiveProcess', '/v', 'ActiveUser', '/t', 'REG_DWORD', '/d', '39734273', '/f']);
    const off = 'Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\';
    await reg(`${off}Overwatch`, { DisplayName: 'Overwatch 2', InstallLocation: path.join(root, 'Overwatch'), UninstallString: '"C:\\ProgramData\\Battle.net\\Agent\\Blizzard Uninstaller.exe" --lang=enUS --uid=prometheus --displayname="Overwatch"' });
    await reg(`${off}Riot Game valorant.live`, { DisplayName: 'VALORANT', InstallLocation: path.join(root, 'VALORANT', 'live').replaceAll('\\', '/'), UninstallString: '"C:\\Riot Games\\Riot Client\\RiotClientServices.exe" --uninstall-product=valorant --uninstall-patchline=live' });
    await reg(`${off}Editor`, { DisplayName: 'An editor', InstallLocation: path.join(root, 'Editor'), UninstallString: 'x' });
    await reg('Software\\GOG.com\\Games\\2', { gameName: 'INSIDE', path: path.join(root, 'Inside') });

    app = createApp({ dbFile: ':memory:', password: 'a long password', log: quiet, scheduler: false });
    await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
    const at = app.server.address().port; ({ db } = app.app);
    // what stands between this PC and Vestigo: it hears everything, can be away, and can lie
    front = http.createServer((req, res) => {
      const parts = []; req.on('data', (d) => parts.push(d)); req.on('end', () => {
        const body = Buffer.concat(parts); seen.push({ url: req.url, auth: req.headers.authorization, body: body.toString() });
        if (req.method === 'POST' && mode === 'away') { req.socket.destroy(); return; }
        if (req.method === 'POST' && mode === 'lie') { res.writeHead(410, { 'Content-Type': 'application/json', 'X-Vestigo-Signature': '0'.repeat(64) }); res.end('{"error":"This PC was disconnected in Vestigo","details":{"code":"key_ended"}}'); return; }
        if (req.method === 'POST' && mode === 'turn') { res.writeHead(307, { Location: `${base}/elsewhere` }); res.end(); return; }
        const out = http.request({ host: '127.0.0.1', port: at, path: req.url, method: req.method, headers: req.headers }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
        out.end(body);
      });
    });
    await new Promise((r) => front.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${front.address().port}`;
    const full = app.app.auth.createToken('me').token;
    api = async (method, url, body) => (await fetch(`http://127.0.0.1:${at}/api/v1${url}`, { method, headers: { Authorization: `Bearer ${full}`, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) })).json();
    for (const platform of ['gog', 'epic', 'pcgames']) await api('POST', '/accounts', { platform, config: {} });
    ({ token, sums } = await api('POST', '/galaxy/keys', {}));
  });
  after(async () => {
    for (const p of started) p.kill();
    try { await ps(`& ([scriptblock]::Create([IO.File]::ReadAllText('${path.resolve('public/helper/windows.ps1')}'))) -Remove`); } catch { /* gone already */ }
    galaxy?.close(); front?.close(); front?.closeAllConnections(); await app?.close();
  });

  let ready = false; // (without the program the rest only waits for nothing)
  const step = (name, work) => test(name, async () => { assert.ok(ready, 'it was not set up'); await work(); });

  test('a line that is not right leaves nothing behind', async () => {
    assert.match(await ps(line('vt_nope')), /not complete/);
    assert.match(await ps(line('')), /Copy the whole line/);
    assert.match(await ps(PC_LINE.windows({ at: base, key: token, sums: { windows: '0'.repeat(64) } })), /not the script/);
    assert.ok(!fs.existsSync(home)); assert.deepEqual(await pids(), []);
  });

  test('downloaded Windows setup confirms the server and choices before installing, with no command to paste', async () => {
    const file = path.join(root, 'Vestigo PC Game Tool.ps1');
    const response = await fetch(base + '/helper/windows.ps1?v=' + sums.windows);
    assert.equal(response.status, 200);
    const script = Buffer.from(await response.arrayBuffer());
    fs.writeFileSync(file, script);
    assert.ok(!script.includes(token));
    const setup = (at, hash = sums.windows) => windowsSetupCode({ at, key: token, sums: { windows: hash }, share: 'pcgames' });
    // Stand in for a user pasting into Read-Host. Nothing private is in the command.
    const install = (code, confirm) => run('powershell.exe', ['-NoProfile', '-Command', `
      function Read-Host {
        param([string]$Prompt, [switch]$AsSecureString)
        if ($AsSecureString) {
          $answer = [System.Security.SecureString]::new()
          foreach ($letter in $env:TEST_CODE.ToCharArray()) { $answer.AppendChar($letter) }
          $answer.MakeReadOnly()
          return $answer
        }
        if ($Prompt -like 'Install for*') { return $env:TEST_CONFIRM }
      }
      & '${file}'
    `], { env: { ...process.env, TEST_CODE: code, TEST_CONFIRM: confirm }, timeout: 90_000 });
    seen.length = 0;
    assert.match(await install('incomplete', 'Y'), /not recognized/);
    assert.match(await install(setup(base, '0'.repeat(64)), 'Y'), /does not match/);
    const remote = 'http://linux-box.home:7720';
    const cancel = await install(setup(remote), 'N');
    assert.ok(cancel.includes(remote) && cancel.includes('PC game sessions'), cancel);
    assert.ok(!fs.existsSync(home));
    assert.equal(seen.length, 0);
    const code = setup(base);
    const out = await install(code, 'Y');
    assert.match(out, /Done\./, out);
    assert.ok(!out.includes(token) && !out.includes(code));
    await until('the downloaded tool is running', async () => (await pids()).length === 1);
    assert.ok(seen.some(x => x.url === '/api/v1/galaxy/report' && JSON.parse(x.body).share === 'pcgames'));
    assert.ok(!seen.some(x => JSON.stringify(x).includes(token) || JSON.stringify(x).includes(code)));
    await stopHelper();

    // The original remote server could be offline. Setup must not silently
    // replace queued sessions or send them to the new server.
    const state = path.join(home, 'state.txt');
    const settings = path.join(home, 'settings.txt');
    const old = fs.readFileSync(state), original = fs.readFileSync(settings);
    try {
      for (const kind of ['played', 'playing']) {
        const pending = Buffer.from(kind + '\t10000\t90000\t0\tea\tsynthetic\tPending game\r\n');
        fs.writeFileSync(state, Buffer.concat([old, pending]));
        seen.length = 0;
        const cancelled = await install(code, 'Y'); // no answer to the separate discard question
        assert.match(cancelled, /unsent or unfinished play/);
        assert.deepEqual(fs.readFileSync(state), Buffer.concat([old, pending]));
        assert.deepEqual(fs.readFileSync(settings), original);
        assert.equal(seen.length, 0);
        assert.deepEqual(await pids(), []);
      }
    } finally { fs.writeFileSync(state, old); }
  });

  // Exercise the real menu callbacks in a disposable process. No remote control endpoint in the installer.
  test('tray choices, local pause, bounded quit and unsent session privacy', async () => {
    const dir = path.join(root, 'Tray check'); fs.mkdirSync(dir);
    const file = path.join(dir, 'test.cs'), bin = path.join(dir, 'test.exe');
    const tool = fs.readFileSync(path.resolve('public/helper/windows.ps1'), 'utf8').split("$Source = @'")[1].split("\n'@")[0];
    const spec = String.raw`
static partial class Helper {
  static void Require(bool yes, string why) { if (!yes) throw new Exception(why); }
  static Forms.MenuItem Button(Forms.Menu.MenuItemCollection items, string title) {
    foreach (Forms.MenuItem item in items) if (item.Text == title) return item;
    throw new Exception(title);
  }
  static string TextOf(Payload body) {
    using (MemoryStream s = new MemoryStream()) {
      body.WriteTo(s);
      Require(body.Length == s.Length && s.Length > 0, "content length");
      using (SHA256 h = SHA256.Create()) Require(Hex(body.Digest()) == Hex(h.ComputeHash(s.ToArray())), "wire digest");
      return Encoding.UTF8.GetString(s.GetBuffer(), 0, (int)s.Length);
    }
  }
  public static void Verify(string address) {
    server = address; key = new string('a',64);
    Options("pcgames");
    Thread tray = new Thread(Tray); tray.SetApartmentState(ApartmentState.STA); tray.IsBackground = true; tray.Start();
    Require(SpinWait.SpinUntil(delegate { return trayControl != null || quit; }, 8000), "tray unavailable");
    Forms.Control control = trayControl;
    Require(control != null, "tray not created");
    control.Invoke(new Action(delegate {
      Forms.Menu.MenuItemCollection menu = control.ContextMenu.MenuItems;
      Button(menu, "Pause tracking").PerformClick();
      Require(paused && File.Exists(PauseFile), "pause not persisted");
      Button(Button(menu,"Sharing settings").MenuItems,"Show live play").PerformClick();
    }));
    long at = Now();
    playing.Add(new Play { Store="ea", Title="A", Start=at-120000 });
    StopTiming(at);
    Require(played.Count == 1 && played[0].End == at && playing.Count == 0, "session cut");
    Require(requested == "pcgames,live", "menu did not select live");
    ApplySharing(Interlocked.Exchange(ref requested,null), at);
    Require(paused && File.Exists(PauseFile), "a setting resumed tracking");
    Options("galaxy"); LoadSettings();
    Require(Timing && Live && !SendName && !Games.Stores && !Games.Folders, "incorrect persisted settings");
    control.Invoke(new Action(delegate { Button(control.ContextMenu.MenuItems, "Resume tracking").PerformClick(); }));
    Require(!paused && !File.Exists(PauseFile), "resume");
    ApplySharing("galaxy", at);
    Require(played.Count == 0 && !Timing && !Live && !TextOf(Body(played,null)).Contains("watch"), "disabled scope");
    Require(!File.ReadAllText(StateFile).Contains("played\t"), "queue still on disk");
    Payload library = Galaxy.Read();
    Require(library.Epic && library.Parts.Count >= 20, "large fixture or Epic missing");
    Payload upload = Body(played, library);
    foreach (byte[] block in library.Parts) {
      Require(block.Length < 20000 && upload.Parts.Contains(block), "oversized or copied block");
    }
    string wire = TextOf(upload);
    Require(TextOf(upload) == wire && !wire.Contains("steam_1"), "replay or scope");
    File.WriteAllText(Path.Combine(Here, "synthetic.json"), wire, new UTF8Encoding(false));
    Thread waiting = new Thread(new ThreadStart(delegate { try { Post(CheckOnly); } catch (Exception) { } }));
    waiting.IsBackground = true; waiting.Start();
    Require(SpinWait.SpinUntil(delegate { return Interlocked.CompareExchange(ref sending,null,null) != null; }, 8000), "no pending report");
    Thread.Sleep(300);
    Require(waiting.IsAlive, "server did not hold the request");
    control.Invoke(new Action(delegate { Button(control.ContextMenu.MenuItems, "Quit until next sign-in").PerformClick(); }));
    Require(quit && waiting.Join(4000), "quit waited for the server");
    PostThreadMessage(trayId, 0x0012, IntPtr.Zero, IntPtr.Zero);
    Require(tray.Join(3000), "did not exit");
  }
}
class TrayCheck {
  public static void Main(string[] args) {
    try { Helper.Verify(args[0]); Console.WriteLine("Tray OK"); }
    catch (Exception e) { Console.WriteLine(e.ToString()); }
  }
}`;
    fs.writeFileSync(file, tool.replace('static class Helper {', 'static partial class Helper {') + spec);
    const compiler = path.join(process.env.SystemRoot, 'Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe');
    const compile = await run(compiler, ['/nologo', '/main:TrayCheck', '/r:System.dll', '/r:System.Core.dll', '/r:System.Security.dll', '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll', '/out:' + bin, file]);
    assert.ok(fs.existsSync(bin), compile);
    const stalled = http.createServer(req => { req.resume(); });
    await new Promise(resolve => stalled.listen(0, '127.0.0.1', resolve));
    try {
      galaxy.exec(`WITH RECURSIVE titles(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM titles WHERE n < 12000)
        INSERT INTO GameTimes SELECT 1, 'gog_test_' || n, n FROM titles`);
      const output = await run(bin, ['http://127.0.0.1:' + stalled.address().port], { timeout: 25_000 });
      assert.match(output, /Tray OK/, output);
      const report = JSON.parse(fs.readFileSync(path.join(dir, 'synthetic.json'), 'utf8'));
      const large = report.times.filter(x => x.key.startsWith('gog_test_'));
      assert.equal(large.length, 12000);
      assert.equal(new Set(large.map(x => x.key)).size, 12000);
      for (const row of large) assert.equal(row.key, 'gog_test_' + row.minutes);
      assert.equal(report.watch, undefined);
    } finally {
      stalled.closeAllConnections(); stalled.close();
      galaxy.exec("DELETE FROM GameTimes WHERE releaseKey GLOB 'gog_test_*'");
    }
  });

  test('Galaxy-only starts without game detection, a real PC name or a report dump', async () => {
    seen.length = 0;
    const out = await ps(PC_LINE.windows({ at: base, key: token, sums, share: 'galaxy' }));
    assert.match(out, /Done\./, out);
    await until('it runs', async () => (await pids()).length === 1);
    const reports = seen.filter(x => x.auth).map(x => JSON.parse(x.body));
    assert.ok(reports.length > 0);
    for (const r of reports) {
      assert.equal(r.pc, 'Windows PC');
      assert.equal(r.share, 'galaxy');
      assert.ok(!r.watch);
    }
    assert.ok(!fs.existsSync(path.join(home, 'last-sent.json')));
    await stopHelper();
  });

  for (const shell of ['pwsh.exe', 'powershell.exe']) test(`one line sets it up, from ${shell}`, async () => {
    const out = await ps(line(token, path.join(root, 'My Games')), shell);
    assert.match(out, /GOG: 2 played games[\s\S]*Epic: 1 played games[\s\S]*Installed here:.*Battle\.net 1.*GOG 1.*Riot 1[\s\S]*Done\./, out);
    assert.deepEqual(games(), [[TITLE, 'gog', 600], ['Inside', 'gog', 90], ['Control', 'epic', 300]]);
    await until('it runs', async () => (await pids()).length === 1); ready = true;
  });

  step('the key is on no wire and in no file, and nothing listens', async () => {
    const k = crypto.createHash('sha256').update(token).digest('hex');
    for (const f of fs.readdirSync(home)) { const text = fs.readFileSync(path.join(home, f), 'latin1'); assert.ok(!text.includes(token) && !text.includes(k), f); }
    assert.ok(seen.some((x) => x.auth?.startsWith('Vestigo1 ')));
    for (const x of seen) assert.ok(!JSON.stringify(x).includes(token) && !JSON.stringify(x).includes(k));
    assert.ok(!seen.some((x) => x.body.includes('Portal')), 'what Galaxy knows of other stores stays on the PC');
    const [pid] = await pids();
    assert.equal(await ps(`@(Get-NetTCPConnection -State Listen -OwningProcess ${pid} -ErrorAction SilentlyContinue).Count + @(Get-NetUDPEndpoint -OwningProcess ${pid} -ErrorAction SilentlyContinue).Count`), '0');
    assert.match(await ps(`(Get-Process -Id ${pid}).Modules.FileName -join "\`n"`), /clr/i);
    const loaded = (await ps(`(Get-Process -Id ${pid}).Modules.FileName -join "\`n"`)).split(/\r?\n/).filter((x) => x && !/^c:\\windows\\/i.test(x) && x.toLowerCase() !== exe().toLowerCase());
    assert.deepEqual(loaded, [], 'only Windows’ own libraries');
    assert.match(await ps(`(Get-ScheduledTask 'Vestigo PC Game Tool').Principal.RunLevel`), /Limited/);
    console.log('who may open its folder:', await run('icacls.exe', [home]));
  });

  step('from here on it looks every two seconds', async () => {
    await stopHelper();
    const f = path.join(home, 'settings.txt'); fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(/look=\d+/, `look=${LOOK}`));
    await startHelper();
  });

  step('a game from Battle.net: playing now, then one sitting with its real times', async () => {
    const idle = await start(path.join(root, 'VALORANT', 'live', 'VALORANT.exe'), 'no window'); const launcher = await start(path.join(root, 'Overwatch', 'Overwatch Launcher.exe'));
    const helper = await start(path.join(root, 'XboxGames', 'Halo', 'Content', 'gamelaunchhelper.exe')); const java = await start(path.join(root, 'jre', 'javaw.exe')); const editor = await start(path.join(root, 'Editor', 'editor.exe'));
    await sleep(LOOK * 3000);
    assert.deepEqual(db.prepare('SELECT title FROM presence').all(), [], 'a launcher, a program without a window, any Java and no game at all');
    const game = await start(path.join(root, 'Overwatch', '_retail_', 'Overwatch.exe'));
    const steam = await start(path.join(root, 'Steam', 'steamapps', 'common', 'Portal 2', 'portal2.exe')); const halo = await start(path.join(root, 'XboxGames', 'Halo', 'Content', 'halo.exe')); const other = await start(path.join(root, 'Some Launcher', 'Star Game', 'bin', 'x64', 'sg.exe'));
    await until('it shows as playing', () => open('Overwatch 2') && open('Portal 2') && open('Halo & Friends') && open('Star Game'), 20);
    // stopped and started in the middle: still one sitting
    await sleep(20_000); await stopHelper(); await startHelper();
    await sleep(Math.max(0, game.at + 65_000 - Date.now())); const end = await game.stop(); await sleep(2000); for (const x of [steam, halo, other]) await x.stop();
    const [s] = await until('it is a sitting', () => { const x = plays('Overwatch 2'); return x.length && x; }, 30);
    await until('so are the others', () => plays('Portal 2').length && plays('Halo & Friends').length && plays('Star Game').length, 30);
    assert.deepEqual(['Portal 2', 'Halo & Friends', 'Star Game'].map((x) => plays(x)[0].d), ['Steam', 'Xbox app', null]);
    assert.deepEqual(db.prepare("SELECT ext_id FROM entries WHERE platform = 'pcgames' ORDER BY ext_id").all().map((x) => x.ext_id), ['battlenet:prometheus', 'folder:star game', 'steam:620', 'xbox:1777844608']);
    assert.ok(seen.some((x) => x.body.includes('"steam_user":"76561198000000001"')));
    assert.equal(plays('Overwatch 2').length, 1); assert.equal(s.d, 'Battle.net'); assert.equal(s.p, 'pcgames'); assert.equal(s.c, 'exact');
    near(s.a, game.at, 3000, 'its start'); near(s.b, end, 3000, 'its end');
    assert.ok(!open('Overwatch 2'));
    for (const x of [idle, launcher, helper, java, editor]) await x.stop();
    assert.ok(!games().some((g) => /VALORANT|javaw|editor/i.test(g[0])), JSON.stringify(games()));
  });

  step('Vestigo away, then lied about: nothing is lost and the helper stays', async () => {
    mode = 'away';
    const game = await start(path.join(root, 'My Games', 'Hades v1.38 [GOG]', 'x64', 'Hades.exe')); await sleep(66_000); const end = await game.stop();
    await until('it is kept', () => /\nplayed\t/.test(fs.readFileSync(path.join(home, 'state.txt'), 'utf8')), 30);
    mode = 'lie'; seen.length = 0; await until('it asked again', () => seen.some((x) => x.auth), 60); await sleep(3000);
    assert.ok(fs.existsSync(exe()), 'an unsigned "disconnected" removes nothing'); assert.equal((await pids()).length, 1);
    mode = 'turn'; seen.length = 0; await until('and again', () => seen.some((x) => x.auth), 60); await sleep(3000);
    assert.ok(!seen.some((x) => x.url === '/elsewhere'), 'it is sent nowhere else');
    mode = 'pass';
    const [s] = await until('the sitting arrives', () => { const x = plays('Hades'); return x.length && x; }, 60);
    near(s.a, game.at, 3000, 'its start'); near(s.b, end, 3000, 'its end'); assert.equal(s.d, null);
  });

  step('a GOG game Galaxy counts: Galaxy’s minutes at the real times', async () => {
    const client = await start(path.join(root, 'Galaxy', 'GalaxyClient.exe')); const game = await start(path.join(root, 'Inside', 'INSIDE.exe'));
    await until('it shows as playing', () => open('Inside'), 20); await sleep(Math.max(0, game.at + 66_000 - Date.now()));
    const end = await game.stop(); play('gog_2', 'Inside', 92, end);
    await until('Galaxy’s minutes arrive', () => games().some((g) => g[0] === 'Inside' && g[2] === 92), 90);
    const [s, more] = plays('Inside'); assert.equal(more, undefined); assert.equal(s.p, 'gog'); assert.equal(s.m, 2);
    near(s.b, end, 3000, 'its end'); await client.stop();
    galaxy.exec('BEGIN IMMEDIATE'); play('gog_2', 'Inside', 999, Date.now()); await sleep(LOOK * 25_000); galaxy.exec('ROLLBACK');
    assert.ok(games().some((g) => g[0] === 'Inside' && g[2] === 92), 'read while Galaxy is writing');
  });

  step('how much it takes', async () => {
    const [pid] = await pids(); const use = async () => JSON.parse(await ps(`$p = Get-Process -Id ${pid}; @{ cpu = $p.TotalProcessorTime.TotalMilliseconds; ws = $p.WorkingSet64 / 1MB; private = $p.PrivateMemorySize64 / 1MB; threads = $p.Threads.Count; handles = $p.HandleCount } | ConvertTo-Json`));
    const a = await use(); await sleep(40_000); const b = await use(); const looks = 40 / LOOK;
    console.log('helper:', JSON.stringify(b), `cpu for each look: ${((b.cpu - a.cpu) / looks).toFixed(1)} ms`, `programs running: ${await ps('(Get-Process).Count')}`, `size: ${fs.statSync(exe()).size}`);
    assert.ok(b.private < 60, `${b.private} MB`); assert.ok((b.cpu - a.cpu) / looks < 60, 'CPU');
  });

  step('disconnected in Vestigo: it takes itself off', async () => {
    for (const t of await api('GET', '/tokens')) if (t.scope === 'helper') await api('DELETE', `/tokens/${t.id}`);
    await until('it is gone', () => !fs.existsSync(home), 90);
    assert.deepEqual(await pids(), []);
    assert.equal(await ps("@(Get-ScheduledTask -TaskName 'Vestigo PC Game Tool' -ErrorAction SilentlyContinue).Count"), '0');
  });
});
