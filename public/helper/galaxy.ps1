# Vestigo's GOG Galaxy helper for Windows.
#
# GOG Galaxy keeps how long you played each game in a database on this PC. This script reads it every ten
# minutes and sends Vestigo the name, minutes and last play of your GOG and Epic games. That is all it sends:
# games of other stores and Galaxy's own sign-ins stay here. It only reads Galaxy's file, never signs in to
# GOG or Epic, and needs no administrator.
#
# It is set up with the line Vestigo shows under Accounts. To take it off, disconnect this PC there: the
# script then removes itself. Or run it with -Remove.
#
# (Plain ASCII, and nothing newer than the Windows PowerShell 5.1 that comes with Windows.)
param(
  [string]$Server,
  [string]$Key,
  [string]$Database,
  [switch]$Run,
  [switch]$Remove
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$TaskName = 'Vestigo GOG Galaxy helper'
$OnWindows = [Environment]::OSVersion.Platform -eq 'Win32NT'
$Base = [Environment]::GetFolderPath('LocalApplicationData')
$Folder = Join-Path (Join-Path $Base 'Vestigo') 'galaxy-helper'
$Script = Join-Path $Folder 'galaxy.ps1'
$SettingsFile = Join-Path $Folder 'settings.json'
$LogFile = Join-Path $Folder 'last-run.txt'

function Initialize-Sqlite {
  if ('VestigoGalaxy.Reader' -as [type]) { return }
  # The SQLite that is part of Windows. (Elsewhere, for the tests: the system's own.)
  $library = if ($OnWindows) { 'winsqlite3' } else { 'sqlite3' }
  Add-Type -TypeDefinition (@'
using System;
using System.Runtime.InteropServices;
using System.Text;
namespace VestigoGalaxy {
  public sealed class Reader : IDisposable {
    const string Lib = "@@LIB@@";
    [DllImport(Lib)] static extern int sqlite3_open_v2(byte[] file, out IntPtr db, int flags, IntPtr vfs);
    [DllImport(Lib)] static extern int sqlite3_close(IntPtr db);
    [DllImport(Lib)] static extern int sqlite3_busy_timeout(IntPtr db, int ms);
    [DllImport(Lib)] static extern int sqlite3_exec(IntPtr db, byte[] sql, IntPtr callback, IntPtr arg, IntPtr error);
    [DllImport(Lib)] static extern int sqlite3_prepare_v2(IntPtr db, byte[] sql, int length, out IntPtr statement, IntPtr tail);
    [DllImport(Lib)] static extern int sqlite3_step(IntPtr statement);
    [DllImport(Lib)] static extern int sqlite3_finalize(IntPtr statement);
    [DllImport(Lib)] static extern IntPtr sqlite3_column_text(IntPtr statement, int column);
    [DllImport(Lib)] static extern int sqlite3_column_bytes(IntPtr statement, int column);
    [DllImport(Lib)] static extern IntPtr sqlite3_errmsg(IntPtr db);
    IntPtr db;
    static byte[] Z(string s) { return Encoding.UTF8.GetBytes(s + "\0"); }
    static string Text(IntPtr p, int length) {
      if (p == IntPtr.Zero) return null;
      if (length < 0) { length = 0; while (Marshal.ReadByte(p, length) != 0) length++; }
      byte[] b = new byte[length]; Marshal.Copy(p, b, 0, length);
      return Encoding.UTF8.GetString(b);
    }
    Exception Problem() { return new InvalidOperationException(Text(sqlite3_errmsg(db), -1)); }
    public Reader(string file, bool readOnly) {
      if (sqlite3_open_v2(Z(file), out db, readOnly ? 1 : 2, IntPtr.Zero) != 0) { Exception e = Problem(); Dispose(); throw e; }
      sqlite3_busy_timeout(db, 5000);
      // (every question below is answered from one moment of a file Galaxy may be writing to)
      if (sqlite3_exec(db, Z("BEGIN"), IntPtr.Zero, IntPtr.Zero, IntPtr.Zero) != 0) { Exception e = Problem(); Dispose(); throw e; }
    }
    static void Quote(StringBuilder o, string s) {
      if (s == null) { o.Append("null"); return; }
      o.Append('"');
      foreach (char c in s) {
        if (c == '"' || c == '\\') o.Append('\\').Append(c);
        else if (c < ' ' || c > '~') o.Append("\\u").Append(((int)c).ToString("x4"));
        else o.Append(c);
      }
      o.Append('"');
    }
    // The rows as JSON text: [{"name":"value",...},...]
    public string Rows(string sql, string[] names) {
      IntPtr st;
      if (sqlite3_prepare_v2(db, Z(sql), -1, out st, IntPtr.Zero) != 0) throw Problem();
      try {
        StringBuilder o = new StringBuilder("["); int step; bool first = true;
        while ((step = sqlite3_step(st)) == 100) {
          o.Append(first ? "{" : ",{"); first = false;
          for (int i = 0; i < names.Length; i++) {
            if (i > 0) o.Append(',');
            Quote(o, names[i]); o.Append(':');
            IntPtr p = sqlite3_column_text(st, i);
            Quote(o, p == IntPtr.Zero ? null : Text(p, sqlite3_column_bytes(st, i)));
          }
          o.Append('}');
        }
        if (step != 101) throw Problem();
        return o.Append(']').ToString();
      } finally { sqlite3_finalize(st); }
    }
    public void Dispose() { if (db != IntPtr.Zero) { sqlite3_close(db); db = IntPtr.Zero; } }
  }
}
'@).Replace('@@LIB@@', $library)
}

function Read-Tables([string]$File, [bool]$ReadOnly) {
  $db = New-Object VestigoGalaxy.Reader -ArgumentList $File, $ReadOnly
  try {
    $own = { param($c) "($c LIKE 'gog\_%' ESCAPE '\' OR $c LIKE 'epic\_%' ESCAPE '\')" }
    $played = "(SELECT releaseKey FROM GameTimes WHERE minutesInGame > 0 AND $(& $own 'releaseKey') UNION SELECT gameReleaseKey FROM LastPlayedDates WHERE $(& $own 'gameReleaseKey'))"
    $parts = @(
      '"times":' + $db.Rows("SELECT CAST(userId AS TEXT), releaseKey, minutesInGame FROM GameTimes WHERE minutesInGame > 0 AND $(& $own 'releaseKey')", @('user', 'key', 'minutes'))
      '"played":' + $db.Rows("SELECT CAST(userId AS TEXT), gameReleaseKey, lastPlayedDate FROM LastPlayedDates WHERE $(& $own 'gameReleaseKey')", @('user', 'key', 'at'))
      '"names":' + $db.Rows("SELECT CAST(p.userId AS TEXT), p.releaseKey, t.type, p.value FROM GamePieces p JOIN GamePieceTypes t ON t.id = p.gamePieceTypeId WHERE t.type IN ('title', 'originalTitle') AND p.releaseKey IN $played", @('user', 'key', 'type', 'value'))
      '"extras":' + $db.Rows("SELECT releaseKey FROM ReleaseProperties WHERE isDlc = 1 AND releaseKey IN $played", @('key'))
    )
    return $parts -join ','
  } finally { $db.Dispose() }
}

function Read-Galaxy([string]$File) {
  Initialize-Sqlite
  try { return Read-Tables $File $true } catch { $why = $_.Exception.Message }
  # A file that can't be read where it is (a folder this user can't write to): a copy of it, gone again at once
  $copy = Join-Path ([IO.Path]::GetTempPath()) ('vestigo-' + [Guid]::NewGuid().ToString('N'))
  [void](New-Item -ItemType Directory -Path $copy)
  try {
    foreach ($end in '', '-wal') {
      if (Test-Path -LiteralPath ($File + $end)) { Copy-Item -LiteralPath ($File + $end) -Destination (Join-Path $copy ('g.db' + $end)) }
    }
    return Read-Tables (Join-Path $copy 'g.db') $false
  } catch { throw "GOG Galaxy's database could not be read: $why" } finally { Remove-Item -LiteralPath $copy -Recurse -Force }
}

function Send-Play([string]$To, [string]$With, [string]$Tables) {
  Add-Type -AssemblyName System.Net.Http
  try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch { }
  $pc = [regex]::Replace([Environment]::MachineName, '[^A-Za-z0-9._-]', '')
  $client = New-Object System.Net.Http.HttpClient
  $client.Timeout = [TimeSpan]::FromSeconds(90)
  try {
    $request = New-Object System.Net.Http.HttpRequestMessage -ArgumentList ([System.Net.Http.HttpMethod]::Post), "$To/api/v1/galaxy/report"
    $request.Headers.Authorization = New-Object System.Net.Http.Headers.AuthenticationHeaderValue -ArgumentList 'Bearer', $With
    $request.Content = New-Object System.Net.Http.StringContent -ArgumentList "{`"pc`":`"$pc`",$Tables}", ([Text.Encoding]::UTF8), 'application/json'
    try { $response = $client.SendAsync($request).GetAwaiter().GetResult() } catch {
      $e = $_.Exception; while ($e.InnerException) { $e = $e.InnerException }
      throw "Vestigo did not answer at $To. $($e.Message)"
    }
    $text = $response.Content.ReadAsStringAsync().GetAwaiter().GetResult()
    $answer = $null
    try { $answer = $text | ConvertFrom-Json } catch { }
    return @{ Status = [int]$response.StatusCode; Answer = $answer }
  } finally { $client.Dispose() }
}

function Find-Database([string]$Given) {
  if ($Given) { return $Given }
  return [IO.Path]::Combine([Environment]::GetFolderPath('CommonApplicationData'), 'GOG.com', 'Galaxy', 'storage', 'galaxy-2.0.db')
}

function Write-Log([string]$Line) {
  [IO.File]::WriteAllText($LogFile, (Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + '  ' + $Line + "`r`n")
}

# The key, locked so only this Windows user can open it, and back. (By .NET itself: the commands for it are in a
# module that Windows PowerShell can't load when PowerShell 7 started it.)
function Convert-Key([string]$Text, [switch]$Back) {
  $from = if ($Back) { [Convert]::FromBase64String($Text) } else { [Text.Encoding]::UTF8.GetBytes($Text) }
  if ($OnWindows) {
    foreach ($part in 'System.Security', 'System.Security.Cryptography.ProtectedData') {
      if (-not ('Security.Cryptography.ProtectedData' -as [type])) { try { Add-Type -AssemblyName $part } catch { } }
    }
    $who = [Security.Cryptography.DataProtectionScope]::CurrentUser
    $from = if ($Back) { [Security.Cryptography.ProtectedData]::Unprotect($from, $null, $who) } else { [Security.Cryptography.ProtectedData]::Protect($from, $null, $who) }
  }
  if ($Back) { return [Text.Encoding]::UTF8.GetString($from) }
  return [Convert]::ToBase64String($from)
}

function Uninstall {
  if ($OnWindows) { Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue | Unregister-ScheduledTask -Confirm:$false }
  if (Test-Path -LiteralPath $Folder) { Remove-Item -LiteralPath $Folder -Recurse -Force }
}

function Install-Task {
  $shell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
  $line = "-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$Script`" -Run"
  # (started by conhost --headless, so no window flashes up over a game)
  $action = New-ScheduledTaskAction -Execute (Join-Path $env:SystemRoot 'System32\conhost.exe') -Argument "--headless `"$shell`" $line"
  $trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(10) -RepetitionInterval (New-TimeSpan -Minutes 10)
  $options = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 5)
  $about = 'Sends the play time GOG Galaxy keeps on this PC to your Vestigo. Disconnect this PC in Vestigo to remove it.'
  [void](Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $options -Description $about -Force)
}

if ($Remove) {
  Uninstall
  Write-Host 'The Vestigo helper is gone from this PC. What it sent stays in Vestigo.'
  return
}

if ($Run) {
  try {
    $saved = [IO.File]::ReadAllText($SettingsFile) | ConvertFrom-Json
    $secret = Convert-Key $saved.key -Back
    $file = Find-Database $saved.database
    if (-not (Test-Path -LiteralPath $file)) { Write-Log 'GOG Galaxy is not on this PC any more.'; return }
    $sent = Send-Play $saved.server $secret (Read-Galaxy $file)
    if ($sent.Answer.details.code -eq 'key_ended') { Uninstall; return }
    if ($sent.Status -eq 200) { Write-Log 'Sent.' } else { Write-Log "Vestigo answered $($sent.Status): $($sent.Answer.error)" }
  } catch { try { Write-Log $_.Exception.Message } catch { } }
  return
}

# ---------- setting it up ----------
$Server = "$Server".Trim().TrimEnd('/')
if ($Server -notmatch '^https?://[^\s/]' -or -not $Key) { Write-Warning 'Copy the whole line from Vestigo, under Accounts, and paste it here again.'; return }
try {
  $file = Find-Database $Database
  if (-not (Test-Path -LiteralPath $file)) {
    Write-Warning 'GOG Galaxy was not found on this PC. Install it, sign in once, and paste the line again.'
    return
  }
  Write-Host 'Reading your play time from GOG Galaxy...'
  $sent = Send-Play $Server $Key (Read-Galaxy $file)
  if ($sent.Status -ne 200 -or -not $sent.Answer.ok) {
    if ($sent.Answer.details.code -eq 'key_ended') { Write-Warning 'This line is not complete, or this PC was disconnected since. Make a new line in Vestigo, under Accounts.' }
    elseif ($sent.Answer.error) { Write-Warning "Vestigo said: $($sent.Answer.error)" }
    else { Write-Warning "$Server answered, but not as Vestigo does (code $($sent.Status)). If a sign-in page stands in front of it, use its address at home." }
    return
  }
  [void](New-Item -ItemType Directory -Path $Folder -Force)
  $code = $MyInvocation.MyCommand.ScriptBlock
  [IO.File]::WriteAllText($Script, "$code", (New-Object Text.UTF8Encoding -ArgumentList $false))
  $locked = Convert-Key $Key
  [IO.File]::WriteAllText($SettingsFile, (@{ server = $Server; key = $locked; database = $Database } | ConvertTo-Json))
  Write-Log 'Set up.'
  if ($OnWindows) { Install-Task }
  foreach ($a in $sent.Answer.accounts) {
    $name = if ($a.platform -eq 'gog') { 'GOG' } else { 'Epic' }
    Write-Host "  $name`: $($a.games) played games"
  }
  Write-Host 'Done. Vestigo now follows along by itself while this PC is on. You can close this window.' -ForegroundColor Green
} catch {
  Write-Warning $_.Exception.Message
}
