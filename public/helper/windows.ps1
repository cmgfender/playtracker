# Vestigo PC Game Tool (alpha), for Windows.
#
# Galaxy only reads GOG and Epic history. It never checks running games.
# PC games checks the running program list twice a minute, matches game paths locally and reports
# game IDs, titles, stores and session times. Folder names can become game titles if enabled.
# Live play, Steam and Xbox timing (includes Steam ID), extra discovery and the PC name are optional.
# Reports include the selected settings. Galaxy history includes the Galaxy profile ID.
# The app needs no administrator, reads no game memory, signs in nowhere, opens no port and never
# updates itself. Windows protects the reporting key for this user. Use HTTPS for privacy.
# Reports and replies are signed. Vestigo can pause incoming reports or disconnect this PC.
# Right-click the tray icon to change sharing, pause locally (also stops check-ins), or quit.
#
# Download this file or use the command under Accounts on your gaming PC. The server can run on another host.
# To take it off, disconnect this PC in Accounts: the tool then
# removes itself. Or run this script with -Remove. Everything it keeps is in %LOCALAPPDATA%\Vestigo\pc-game-tool,
# including the pending play times and local privacy choices.
#
# (Plain ASCII, and nothing newer than the Windows PowerShell 5.1 and C# 5 that come with Windows.)
param(
  [string]$Server,
  [string]$Key,
  [string[]]$Folder,
  [ValidatePattern('^(galaxy|pcgames|live|stores|folders|name)(,(galaxy|pcgames|live|stores|folders|name))*$')]
  [string]$Share = 'galaxy',
  [switch]$Remove
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$TaskName = 'Vestigo PC Game Tool'
$Home_ = Join-Path (Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'Vestigo') 'pc-game-tool'
$Exe = Join-Path $Home_ 'VestigoPCGameTool.exe'

$Source = @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using Microsoft.Win32;
using Forms = System.Windows.Forms;
using Drawing = System.Drawing;

[assembly: AssemblyTitle("Vestigo PC Game Tool")]
[assembly: AssemblyProduct("Vestigo PC Game Tool")]
[assembly: AssemblyDescription("Tells your Vestigo which game runs on this PC, from when to when")]
[assembly: AssemblyVersion("1.0.0.0")]

// ---------- what it asks Windows ----------
static class Win {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public struct Entry {
    public uint Size, Usage, Pid; public IntPtr Heap; public uint Module, Threads, Parent; public int Priority; public uint Flags;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string Name;
  }
  public delegate bool Each(IntPtr window, IntPtr arg);
  [DllImport("kernel32")] public static extern bool SetDefaultDllDirectories(uint flags);
  [DllImport("kernel32", SetLastError = true)] public static extern IntPtr CreateToolhelp32Snapshot(uint flags, uint pid);
  [DllImport("kernel32", CharSet = CharSet.Unicode, EntryPoint = "Process32FirstW")] public static extern bool First(IntPtr snapshot, ref Entry e);
  [DllImport("kernel32", CharSet = CharSet.Unicode, EntryPoint = "Process32NextW")] public static extern bool Next(IntPtr snapshot, ref Entry e);
  [DllImport("kernel32")] public static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32")] public static extern bool ProcessIdToSessionId(uint pid, out uint session);
  [DllImport("kernel32")] public static extern IntPtr OpenProcess(uint rights, bool inherit, uint pid);
  [DllImport("kernel32", CharSet = CharSet.Unicode)] public static extern bool QueryFullProcessImageNameW(IntPtr h, uint flags, StringBuilder path, ref uint length);
  [DllImport("kernel32")] public static extern bool GetProcessTimes(IntPtr h, out long born, out long ended, out long kernel, out long user);
  [DllImport("kernel32")] public static extern uint WaitForSingleObject(IntPtr h, uint ms);
  [DllImport("kernel32")] public static extern IntPtr GetCurrentProcess();
  [DllImport("kernel32", EntryPoint = "K32EmptyWorkingSet")] public static extern bool EmptyWorkingSet(IntPtr h);
  [DllImport("user32")] public static extern bool EnumWindows(Each each, IntPtr arg);
  [DllImport("user32")] public static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32")] public static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
}

// ---------- GOG Galaxy's own record, read with the SQLite that is part of Windows ----------
// An upload can span thousands of titles. Keep one set of UTF-8 blocks for signing,
// sending and retrying. A small status check doesn't need an entire block.
sealed class Payload {
  public readonly List<byte[]> Parts = new List<byte[]>();
  public long Length { get; private set; }
  public bool Epic;
  public Payload(string text) { Add(text); }
  public void Add(string text) {
    byte[] part = Encoding.UTF8.GetBytes(text);
    if (part.Length == 0) return;
    Parts.Add(part); Length += part.Length;
  }
  public void Append(Payload other) { Parts.AddRange(other.Parts); Length += other.Length; }
  public void WriteTo(Stream output) {
    foreach (byte[] part in Parts) output.Write(part, 0, part.Length);
  }
  public byte[] Digest() {
    using (SHA256 hash = SHA256.Create()) {
      foreach (byte[] part in Parts) hash.TransformBlock(part, 0, part.Length, null, 0);
      hash.TransformFinalBlock(new byte[0], 0, 0);
      return hash.Hash;
    }
  }
}

sealed class Galaxy : IDisposable {
  const string Lib = "winsqlite3";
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

  public static readonly string File_ = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "GOG.com", "Galaxy", "storage", "galaxy-2.0.db");
  IntPtr db;

  static byte[] Z(string s) { return Encoding.UTF8.GetBytes(s + "\0"); }
  static string Text(IntPtr p, int length) {
    if (p == IntPtr.Zero) return null;
    if (length < 0) { length = 0; while (Marshal.ReadByte(p, length) != 0) length++; }
    byte[] b = new byte[length]; Marshal.Copy(p, b, 0, length);
    return Encoding.UTF8.GetString(b);
  }
  Exception Problem() { return new InvalidOperationException(Text(sqlite3_errmsg(db), -1)); }
  void Check(int code) { if (code != 0) { Exception e = Problem(); Dispose(); throw e; } }
  Galaxy(string file, bool readOnly) {
    Check(sqlite3_open_v2(Z(file), out db, readOnly ? 1 : 2, IntPtr.Zero));
    sqlite3_busy_timeout(db, 5000);
    // (every question below is answered from one moment of a file Galaxy may be writing to)
    Check(sqlite3_exec(db, Z("BEGIN"), IntPtr.Zero, IntPtr.Zero, IntPtr.Zero));
  }
  void Rows(Payload data, string label, string sql, params string[] names) {
    IntPtr st;
    if (sqlite3_prepare_v2(db, Z(sql), -1, out st, IntPtr.Zero) != 0) throw Problem();
    try {
      StringBuilder o = new StringBuilder(label).Append('['); int step; bool first = true;
      while ((step = sqlite3_step(st)) == 100) {
        o.Append(first ? "{" : ",{"); first = false;
        for (int i = 0; i < names.Length; i++) {
          IntPtr p = sqlite3_column_text(st, i);
          string value = p == IntPtr.Zero ? null : Text(p, sqlite3_column_bytes(st, i));
          if (names[i] == "key" && value != null && value.StartsWith("epic_", StringComparison.Ordinal)) data.Epic = true;
          Json.Add(o, i == 0, names[i], value);
        }
        o.Append('}');
        if (o.Length >= 16384) { data.Add(o.ToString()); o.Clear(); }
      }
      if (step != 101) throw Problem();
      data.Add(o.Append(']').ToString());
    } finally { sqlite3_finalize(st); }
  }
  static string Own(string c) { return "(" + c + " LIKE 'gog\\_%' ESCAPE '\\' OR " + c + " LIKE 'epic\\_%' ESCAPE '\\')"; }
  Payload Tables() {
    string played = "(SELECT releaseKey FROM GameTimes WHERE minutesInGame > 0 AND " + Own("releaseKey") + " UNION SELECT gameReleaseKey FROM LastPlayedDates WHERE " + Own("gameReleaseKey") + ")";
    Payload data = new Payload("");
    Rows(data, "\"times\":", "SELECT CAST(userId AS TEXT), releaseKey, minutesInGame FROM GameTimes WHERE minutesInGame > 0 AND " + Own("releaseKey") + " ORDER BY 1, 2", "user", "key", "minutes");
    Rows(data, ",\"played\":", "SELECT CAST(userId AS TEXT), gameReleaseKey, lastPlayedDate FROM LastPlayedDates WHERE " + Own("gameReleaseKey") + " ORDER BY 1, 2", "user", "key", "at");
    Rows(data, ",\"names\":", "SELECT CAST(p.userId AS TEXT), p.releaseKey, t.type, p.value FROM GamePieces p JOIN GamePieceTypes t ON t.id = p.gamePieceTypeId WHERE t.type IN ('title', 'originalTitle') AND p.releaseKey IN " + played + " ORDER BY 2, 3, 1", "user", "key", "type", "value");
    Rows(data, ",\"extras\":", "SELECT releaseKey FROM ReleaseProperties WHERE isDlc = 1 AND releaseKey IN " + played + " ORDER BY 1", "key");
    return data;
  }
  /** The names, minutes and last play of your GOG and Epic games, as JSON. Other stores stay here. */
  public static Payload Read() {
    try { using (Galaxy g = new Galaxy(File_, true)) return g.Tables(); } catch (InvalidOperationException) { }
    // A file that can't be read where it is (a folder this user can't write to): a copy of it, gone again at once
    string copy = Path.Combine(Path.GetTempPath(), "vestigo-" + Guid.NewGuid().ToString("N"));
    Directory.CreateDirectory(copy);
    try {
      foreach (string end in new[] { "", "-wal" }) if (File.Exists(File_ + end)) File.Copy(File_ + end, Path.Combine(copy, "g.db" + end));
      using (Galaxy g = new Galaxy(Path.Combine(copy, "g.db"), false)) return g.Tables();
    } catch (InvalidOperationException e) { throw new Problem("GOG Galaxy's record could not be read: " + e.Message); }
    finally { Directory.Delete(copy, true); }
  }
  /** Changes whenever Galaxy wrote something. */
  public static string Mark() {
    string mark = "";
    foreach (string end in new[] { "", "-wal" }) { FileInfo f = new FileInfo(File_ + end); mark += f.Exists ? f.LastWriteTimeUtc.Ticks + ":" + f.Length + " " : "- "; }
    return mark;
  }
  public void Dispose() { if (db != IntPtr.Zero) { sqlite3_close(db); db = IntPtr.Zero; } }
}

/** Something to tell the person, in words. */
sealed class Problem : Exception { public Problem(string what) : base(what) { } }

static class Json {
  public static StringBuilder Quote(StringBuilder o, string s) {
    if (s == null) return o.Append("null");
    o.Append('"');
    foreach (char c in s) {
      if (c == '"' || c == '\\') o.Append('\\').Append(c);
      else if (c < ' ' || c > '~') o.Append("\\u").Append(((int)c).ToString("x4"));
      else o.Append(c);
    }
    return o.Append('"');
  }
  public static void Add(StringBuilder o, bool first, string name, string value) { if (!first) o.Append(','); Quote(Quote(o, name).Append(':'), value); }
  /** The text under `name` in a small JSON file whose shape is known. */
  public static string Find(string json, string name) {
    Match m = Regex.Match(json, "\"" + name + "\"\\s*:\\s*\"((?:[^\"\\\\]|\\\\.)*)\"");
    if (!m.Success) return null;
    return Regex.Replace(m.Groups[1].Value, "\\\\(u[0-9a-fA-F]{4}|.)", delegate(Match x) {
      string e = x.Groups[1].Value;
      return e.Length == 5 ? ((char)Convert.ToInt32(e.Substring(1), 16)).ToString() : e == "n" ? "\n" : e == "t" ? "\t" : e == "r" ? "\r" : e;
    });
  }
}

// ---------- which games are on this PC, and where ----------
sealed class Game { public string Store, Id, Title; }

static class Games {
  static Dictionary<string, Game> at = new Dictionary<string, Game>(StringComparer.OrdinalIgnoreCase); // folder: game
  static HashSet<string> roots = new HashSet<string>(StringComparer.OrdinalIgnoreCase); // folders with a folder for each game
  public static List<string> Extra = new List<string>();
  public static bool Stores, Folders, Custom;
  static readonly string Windows = Environment.GetFolderPath(Environment.SpecialFolder.Windows).TrimEnd('\\') + "\\";
  static readonly Regex Steam = new Regex(@"^(.*\\steamapps)\\common\\([^\\]+)\\", RegexOptions.IgnoreCase);
  static readonly Regex Store = new Regex(@"^(.*)\\WindowsApps\\([^\\]+)\\", RegexOptions.IgnoreCase);
  // Minecraft: Java Edition is Java, started by one of these or kept in their folders
  static readonly Regex Java = new Regex(@"\\javaw?\.exe$", RegexOptions.IgnoreCase);
  static readonly Regex Minecraft = new Regex(@"\\(\.minecraft|Minecraft Launcher|Microsoft\.4297127D64EC6_8wekyb3d8bbwe|PrismLauncher|MultiMC|minecraft\\Install|ModrinthApp|\.lunarclient|\.technic|ATLauncher|gdlauncher[^\\]*|\.ftba)\\", RegexOptions.IgnoreCase);
  static readonly Regex MinecraftParent = new Regex(@"^(Minecraft(Launcher)?|PrismLauncher|MultiMC|ATLauncher|GDLauncher|Modrinth App|CurseForge|Lunar Client|FTB( Electron)? App)\.exe$", RegexOptions.IgnoreCase);
  // what Windows may take for a game when it fills the screen
  static readonly Regex NoGame = new Regex(@"\\(chrome|firefox|msedge|brave|opera|vivaldi|discord|obs(32|64)?|vlc|mpc-\w+|mpv|potplayer\w*|kodi|plex\w*|jellyfin\w*|code|devenv|rider64|idea64|blender|photoshop|premiere\w*|afterfx|resolve|unity|unrealeditor|unrealengine|godot\w*|teams|ms-teams|zoom|slack|spotify|explorer|powerpnt|winword|excel|acrobat|mstsc|parsec\w*|moonlight|vmware\w*|virtualbox\w*|javaw?|python\w*|node|electron|playnite\.\w+|steam\w*|epicgameslauncher|galaxyclient|eadesktop|ubisoftconnect|upc|battle\.net|xboxpcapp|gamebar\w*|wallpaper(32|64))\.exe$", RegexOptions.IgnoreCase);
  // what comes with a game and isn't the game
  static readonly Regex NotThePlay = new Regex(@"\\(_*CommonRedist|_*Redist\w*|__Installer|EasyAntiCheat\w*|BattlEye|Support)\\|\\[^\\]*(launcher|launchhelper|crash|report(er)?\.|updat(er|e)\.|patcher|anti-?cheat|battleye|unins|setup|install|redist|webhelper|cefprocess|cefsharp|subprocess|voiceproxy|touchup|cleanup|prereq|LeagueClient|RiotClient|BlizzardError|\\EAC|\\BE(Service|Client))[^\\]*$", RegexOptions.IgnoreCase);
  static readonly Regex Launchers = new Regex(@"^(Steam|SteamLibrary|Heroic|Battle\.net|Epic Games( Launcher)?|GOG Galaxy|EA( Games| Desktop| app)?|Ubisoft.*|Riot (Games|Client)|Amazon Games|Rockstar Games( Launcher)?|XboxGames|Playnite|Lutris|Launchers?|itch|Minecraft Launcher|Mods?|Tools|Emulators?)$", RegexOptions.IgnoreCase);

  public static bool Ignored(string path) { return path.StartsWith(Windows, StringComparison.OrdinalIgnoreCase); }

  /** The game this program belongs to, or null. */
  public static Game Of(string path, string parent) {
    if (Java.IsMatch(path) && (Minecraft.IsMatch(path) || MinecraftParent.IsMatch(parent ?? ""))) return new Game { Store = "minecraft", Id = "java", Title = "Minecraft: Java Edition" };
    if (NotThePlay.IsMatch(path)) return null;
    Match m;
    if ((m = Steam.Match(path)).Success) return Stores ? OfSteam(m.Groups[1].Value, m.Groups[2].Value) : null;
    if ((m = Store.Match(path)).Success) { if (!Stores) return null; string at_; return packages.TryGetValue(m.Groups[2].Value, out at_) ? OfXbox(at_) ?? OfXbox(m.Value) : OfXbox(m.Value); }
    int content = path.IndexOf(@"\Content\", StringComparison.OrdinalIgnoreCase);
    Game g = Stores && content > 0 ? OfXbox(path.Substring(0, content + 9)) : null; if (g != null) return g;
    string dir = path, up;
    while ((dir = Path.GetDirectoryName(dir)) != null) if (at.TryGetValue(dir, out g)) return g;
    for (dir = Path.GetDirectoryName(path); dir != null && (up = Path.GetDirectoryName(dir)) != null; dir = up) {
      if (!roots.Contains(up)) continue;
      string name = Path.GetFileName(dir);
      string title = Clean(name);
      if (up.EndsWith(@"\HoYoPlay\games", StringComparison.OrdinalIgnoreCase)) title = Regex.Replace(title, " game$", "", RegexOptions.IgnoreCase);
      return Launchers.IsMatch(name) || title == "" ? null : new Game { Store = "folder", Id = null, Title = title };
    }
    return Folders && KnownToWindows(path) ? new Game { Store = "folder", Id = null, Title = NameOf(path) } : null;
  }
  /** A folder's name without what packers add: "Hades v1.38 [GOG]" is Hades. */
  static string Clean(string name) { return Regex.Replace(Regex.Replace(name.Replace('_', ' '), @"\s*(\[[^\]]*\]|\((?!\d{4}\))[^)]*\))", ""), @"[ -]v?\d+\.\d[\w.]*$", "", RegexOptions.IgnoreCase).Trim(); }

  // ---------- Steam: which app number a folder is, from the list Steam keeps beside it ----------
  static Dictionary<string, Game> steam = new Dictionary<string, Game>(StringComparer.OrdinalIgnoreCase);
  static Game OfSteam(string library, string folder) {
    Game g; if (steam.TryGetValue(library + "|" + folder, out g)) return g;
    try {
      foreach (string f in Directory.GetFiles(library, "appmanifest_*.acf")) {
        string t = File.ReadAllText(f), id = Acf(t, "appid"), name = Acf(t, "name"), at_ = Acf(t, "installdir");
        // (Steam's own parts, SteamVR and Wallpaper Engine are no games)
        if (id != null && name != null && at_ != null) steam[library + "|" + at_] = id == "228980" || id == "250820" || id == "431960" ? null : new Game { Store = "steam", Id = Plain(id), Title = Plain(name) };
      }
    } catch (IOException) { } catch (UnauthorizedAccessException) { }
    return steam.TryGetValue(library + "|" + folder, out g) ? g : null;
  }
  static string Acf(string text, string name) { Match m = Regex.Match(text, "\"" + name + "\"\\s+\"([^\"]*)\"", RegexOptions.IgnoreCase); return m.Success ? m.Groups[1].Value : null; }
  /** The Steam account signed in on this PC, as Steam writes it in profile addresses. */
  public static string SteamUser() {
    try { using (RegistryKey k = Registry.CurrentUser.OpenSubKey(@"Software\Valve\Steam\ActiveProcess")) { object n = k == null ? null : k.GetValue("ActiveUser"); return n is int && (int)n != 0 ? (76561197960265728L + (uint)(int)n).ToString() : null; } }
    catch (System.Security.SecurityException) { return null; }
  }

  // ---------- the Xbox app: every PC game has a MicrosoftGame.config with its title number ----------
  static Dictionary<string, string> packages = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase); // package: where it really is
  static Dictionary<string, Game> xbox = new Dictionary<string, Game>(StringComparer.OrdinalIgnoreCase);
  static Game OfXbox(string folder) {
    folder = folder.TrimEnd('\\'); Game g; if (xbox.TryGetValue(folder, out g)) return g;
    try {
      string file = Path.Combine(folder, "MicrosoftGame.config");
      if (File.Exists(file)) {
        string t = File.ReadAllText(file); uint id;
        Match n = Regex.Match(t, @"<TitleId>\s*(?:0x)?([0-9a-fA-F]{1,8})\s*</TitleId>"), name = Regex.Match(t, "DefaultDisplayName=\"([^\"]+)\"");
        string title = name.Success && !name.Groups[1].Value.StartsWith("ms-resource:") ? WebUtility.HtmlDecode(name.Groups[1].Value) : Path.GetFileName(folder).Equals("Content", StringComparison.OrdinalIgnoreCase) ? Path.GetFileName(Path.GetDirectoryName(folder)) : null;
        if (n.Success && title != null && uint.TryParse(n.Groups[1].Value, System.Globalization.NumberStyles.HexNumber, null, out id)) g = new Game { Store = "xbox", Id = id.ToString(), Title = Plain(title) };
      }
    } catch (IOException) { } catch (UnauthorizedAccessException) { }
    return xbox[folder] = g;
  }

  // ---------- any other launcher: Windows keeps its own list of programs it knows as games ----------
  static HashSet<string> games = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
  static Dictionary<string, string> apps = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase); // folder: what its installer called it
  static bool asked; // (once for each look: Windows adds a game when it first starts)
  public static void Again() { asked = false; }
  static bool KnownToWindows(string path) {
    if (NoGame.IsMatch(path)) return false;
    if (asked) return games.Contains(path);
    asked = true;
    try { using (RegistryKey all = Registry.CurrentUser.OpenSubKey(@"System\GameConfigStore\Children")) if (all != null) foreach (string name in all.GetSubKeyNames()) using (RegistryKey k = all.OpenSubKey(name)) { string f = Get(k, "MatchedExeFullPath"); if (f != "") games.Add(f); } }
    catch (System.Security.SecurityException) { } catch (IOException) { }
    return games.Contains(path);
  }
  static string NameOf(string path) {
    string name; for (string dir = Path.GetDirectoryName(path); dir != null; dir = Path.GetDirectoryName(dir)) if (apps.TryGetValue(dir, out name)) return name;
    try { name = Plain(FileVersionInfo.GetVersionInfo(path).ProductName); } catch (IOException) { name = ""; }
    if (name != "" && !Regex.IsMatch(name, "BootstrapPackagedGame|Unreal|Unity|Microsoft|Electron|^Game$", RegexOptions.IgnoreCase)) return name;
    // the folder it is in, past the ones every engine makes
    for (string dir = Path.GetDirectoryName(path); dir != null && Path.GetDirectoryName(dir) != null; dir = Path.GetDirectoryName(dir)) {
      name = Path.GetFileName(dir); if (!Regex.IsMatch(name, @"^(bin(aries)?|win(32|64|dows|gdk)?|x(86|64)|game|release|retail|live|content|build|client|_?\w*shipping)$", RegexOptions.IgnoreCase)) return Clean(name);
    }
    return Path.GetFileNameWithoutExtension(path);
  }

  static void Add(string store, string id, string title, string folder) {
    if (string.IsNullOrEmpty(folder) || string.IsNullOrEmpty(title)) return;
    try {
      folder = Path.GetFullPath(folder.Trim().Trim('"').Replace('/', '\\')).TrimEnd('\\');
      // (never a whole drive, Program Files or the like, whatever an installer wrote)
      if (folder.Split('\\').Length < 2 || Regex.IsMatch(folder, @"^.:\\?(Program Files( \(x86\))?|Users|ProgramData|Games)?$", RegexOptions.IgnoreCase) || Ignored(folder + "\\")) return;
      if (store == null) apps[folder] = Plain(title);
      else if (!at.ContainsKey(folder)) at[folder] = new Game { Store = store, Id = Plain(id), Title = Plain(title) };
    } catch (ArgumentException) { } catch (NotSupportedException) { } catch (PathTooLongException) { }
  }
  static string Plain(string s) { return Regex.Replace(s ?? "", @"[\x00-\x1f]", " ").Trim(); }
  static string Get(RegistryKey k, string name) { return k.GetValue(name) as string ?? ""; }
  static void Each(string path, Action<string, RegistryKey> with) {
    foreach (RegistryHive hive in new[] { RegistryHive.LocalMachine, RegistryHive.CurrentUser }) foreach (RegistryView view in new[] { RegistryView.Registry64, RegistryView.Registry32 }) {
      try {
        using (RegistryKey root = RegistryKey.OpenBaseKey(hive, view)) using (RegistryKey all = root.OpenSubKey(path)) {
          if (all == null) continue;
          foreach (string name in all.GetSubKeyNames()) {
            try { using (RegistryKey k = all.OpenSubKey(name)) if (k != null) with(name, k); } catch (System.Security.SecurityException) { } catch (IOException) { }
          }
        }
      } catch (System.Security.SecurityException) { } catch (UnauthorizedAccessException) { } catch (IOException) { }
    }
  }

  /** Reads what each store wrote down about the games it installed. */
  public static void Clear() {
    at.Clear(); roots.Clear(); steam.Clear(); xbox.Clear(); packages.Clear(); games.Clear(); apps.Clear();
  }
  public static void List() {
    Clear();
    Each(@"SOFTWARE\GOG.com\Games", delegate(string id, RegistryKey k) { if (Get(k, "dependsOn") == "") Add("gog", id, Get(k, "gameName"), Get(k, "path")); });
    Each(@"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall", delegate(string name, RegistryKey k) {
      string title = Get(k, "DisplayName"), folder = Get(k, "InstallLocation"), off = Get(k, "UninstallString");
      if (Folders) Add(null, null, title, folder);
      Match m;
      if ((m = Regex.Match(off, @"Battle\.net.*--uid=""?([\w.-]+)")).Success) { if (m.Groups[1].Value != "battle.net") Add("battlenet", m.Groups[1].Value, title, folder); }
      else if ((m = Regex.Match(name, @"^Uplay Install (\d+)$")).Success) Add("ubisoft", m.Groups[1].Value, title, folder);
      else if ((m = Regex.Match(name, @"^Riot Game (\w+)\.")).Success) Add("riot", m.Groups[1].Value, title, folder);
      else if (name.StartsWith("AmazonGames/")) Add("amazon", name.Substring(12), title, folder);
      else if ((m = Regex.Match(off, @"Rockstar Games.*-uninstall=(\w+)")).Success) { if (m.Groups[1].Value != "launcher") Add("rockstar", m.Groups[1].Value, title, folder); }
      else if (off.IndexOf("EAInstaller", StringComparison.OrdinalIgnoreCase) >= 0) Add("ea", name.Trim('{', '}'), title, folder);
    });
    Each(@"SOFTWARE\EA Games", delegate(string name, RegistryKey k) { Add("ea", name, Get(k, "DisplayName") == "" ? name : Get(k, "DisplayName"), Get(k, "Install Dir")); });
    try {
      foreach (string f in Directory.GetFiles(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), @"Epic\EpicGamesLauncher\Data\Manifests"), "*.item")) {
        string j = File.ReadAllText(f);
        if (!Regex.IsMatch(j, "\"bIsApplication\"\\s*:\\s*false")) Add("epic", Json.Find(j, "AppName"), Json.Find(j, "DisplayName"), Json.Find(j, "InstallLocation"));
      }
    } catch (IOException) { } catch (UnauthorizedAccessException) { }
    if (Folders) Each(@"SOFTWARE\Legacy Games", delegate(string name, RegistryKey k) { Add("folder", null, Get(k, "ProductName") == "" ? name : Get(k, "ProductName"), Get(k, "InstDir")); });
    if (Stores) Each(@"SOFTWARE\Microsoft\GamingServices\PackageRepository\Root", delegate(string id, RegistryKey k) {
      foreach (string n in k.GetSubKeyNames()) using (RegistryKey one = k.OpenSubKey(n)) { string root = Get(one, "Root"); if (Get(one, "Package") != "" && root != "") packages[Get(one, "Package")] = root.StartsWith(@"\\?\") ? root.Substring(4) : root; }
    });
    if (Custom) foreach (string r in Extra) roots.Add(r.TrimEnd('\\'));
    if (!Folders) return;
    string me = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
    foreach (string r in new[] { me + @"\Games", me + @"\Games\Heroic", Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData) + @"\itch\apps",
      Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles) + @"\HoYoPlay\games" }) roots.Add(r);
    foreach (DriveInfo d in DriveInfo.GetDrives()) if (d.DriveType == DriveType.Fixed) foreach (string r in new[] { "Games", @"Games\Heroic", "GOG Games", @"HoYoPlay\games" }) roots.Add(d.Name + r);
  }
  /** How many games each store has here, for the setup to say. */
  public static SortedDictionary<string, int> Count() {
    SortedDictionary<string, int> n = new SortedDictionary<string, int>();
    foreach (Game g in at.Values) { int x; n.TryGetValue(g.Store, out x); n[g.Store] = x + 1; }
    return n;
  }
}

// ---------- what is being played ----------
sealed class Proc { public IntPtr Handle; public uint Pid; public Game Game; public long Born; public bool Window; }
sealed class Play {
  public string Store, Id, Title; public long Start, Seen, End; public bool Galaxy;
  public string Name { get { return Store + "\t" + (Id ?? "") + "\t" + Title; } }
}

static class Helper {
  static readonly string Here = Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location);
  static readonly string SettingsFile = Path.Combine(Here, "settings.txt"), StateFile = Path.Combine(Here, "state.txt");
  const string Report = "/api/v1/galaxy/report";
  const int Most = 1000; // sittings kept while Vestigo can't be reached
  static readonly DateTime Epoch = new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc);
  static readonly string Gone = "gone";

  static string server, key; static int look = 30; // seconds between two looks; the other times below are made of it
  static volatile string share = "galaxy";
  static volatile bool held;
  static string requested;
  static readonly string HoldFile = Path.Combine(Here, "paused-in-vestigo");
  static bool Timing, Library, Live, SendName;
  static long floor;
  static void Options(string selected) {
    HashSet<string> flags = new HashSet<string>(selected.Split(','));
    share = selected;
    Timing = flags.Contains("pcgames"); Library = flags.Contains("galaxy");
    if (!Timing && !Library) throw new Problem("Choose what to share in Vestigo and copy a new command.");
    Live = Timing && flags.Contains("live");
    SendName = flags.Contains("name");
    Games.Stores = Timing && flags.Contains("stores");
    Games.Folders = Timing && flags.Contains("folders");
    Games.Custom = Timing && flags.Contains("custom");
  }
  static long number; static string galaxySent = ""; // what the last message said
  static List<Play> played = new List<Play>(), playing = new List<Play>(), before = new List<Play>();

  static long Now() { return (DateTime.UtcNow - Epoch).Ticks / 10000; }
  static long FromFile(long t) { return t / 10000 - 11644473600000L; }
  static string Hex(byte[] b) { StringBuilder o = new StringBuilder(); foreach (byte x in b) o.Append(x.ToString("x2")); return o.ToString(); }
  static string Sha(string s) { using (SHA256 h = SHA256.Create()) return Hex(h.ComputeHash(Encoding.UTF8.GetBytes(s))); }
  static string Sign(params string[] parts) { using (HMACSHA256 h = new HMACSHA256(Encoding.ASCII.GetBytes(key))) return Hex(h.ComputeHash(Encoding.UTF8.GetBytes("v1\n" + string.Join("\n", parts)))); }
  static void Log(string line) { try { File.WriteAllText(Path.Combine(Here, "last-run.txt"), DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + "  " + line + "\r\n"); } catch (IOException) { } catch (UnauthorizedAccessException) { } }

  // ---------- what it keeps ----------
  static void Write(string file, string text) {
    File.WriteAllText(file + ".new", text, new UTF8Encoding(false));
    if (File.Exists(file)) File.Replace(file + ".new", file, null); else File.Move(file + ".new", file);
  }
  static byte[] Lock(byte[] b, bool open) { return open ? ProtectedData.Unprotect(b, null, DataProtectionScope.CurrentUser) : ProtectedData.Protect(b, null, DataProtectionScope.CurrentUser); }
  static void SaveSettings() {
    string text = "server=" + server + "\r\nkey=" + Convert.ToBase64String(Lock(Encoding.ASCII.GetBytes(key), false)) + "\r\nlook=" + look + "\r\n";
    text += "share=" + share + "\r\n";
    foreach (string f in Games.Extra) text += "folder=" + f + "\r\n";
    Write(SettingsFile, text);
  }
  static void LoadSettings() {
    foreach (string line in File.ReadAllLines(SettingsFile)) {
      int i = line.IndexOf('='); if (i < 0) continue;
      string v = line.Substring(i + 1).Trim();
      switch (line.Substring(0, i)) {
        case "server": server = v; break;
        case "key": key = Encoding.ASCII.GetString(Lock(Convert.FromBase64String(v), true)); break;
        case "look": int n; if (int.TryParse(v, out n)) look = Math.Max(1, Math.Min(300, n)); break;
        case "folder": Games.Extra.Add(v); break;
        case "share": share = v; break;
      }
    }
    Options(share);
  }
  static long savedAt;
  static void Save() {
    savedAt = Now();
    StringBuilder o = new StringBuilder("number\t" + number + "\r\ngalaxy\t" + galaxySent + "\r\n");
    foreach (Play p in played) o.Append("played\t" + p.Start + "\t" + p.End + "\t" + (p.Galaxy ? 1 : 0) + "\t" + p.Name + "\r\n");
    foreach (List<Play> list in new[] { playing, before }) foreach (Play p in list) o.Append("playing\t" + p.Start + "\t" + (p.End != 0 ? p.End : p.Seen) + "\t" + (p.Galaxy ? 1 : 0) + "\t" + p.Name + "\r\n");
    Write(StateFile, o.ToString());
  }
  static void Load() {
    if (!File.Exists(StateFile)) return;
    foreach (string line in File.ReadAllLines(StateFile)) {
      string[] x = line.Split('\t'); long a, b;
      if (x[0] == "number" && x.Length == 2) long.TryParse(x[1], out number);
      else if (x[0] == "galaxy" && x.Length == 2) galaxySent = x[1];
      else if (Timing && x.Length == 7 && long.TryParse(x[1], out a) && long.TryParse(x[2], out b)) {
        Play p = new Play { Start = a, Seen = b, End = b, Galaxy = x[3] == "1", Store = x[4], Id = x[5] == "" ? null : x[5], Title = x[6] };
        (x[0] == "played" ? played : before).Add(p);
      }
    }
  }

  // ---------- looking ----------
  static Dictionary<uint, string> known = new Dictionary<uint, string>();
  static List<Proc> procs = new List<Proc>();
  static uint session; static long listed, looked, sentAt, tryAt, readAt; static int failed;
  static bool newProgram, galaxyOpen, due, whole; static string galaxyMark = "";
  static Payload pendingGalaxy;
  static readonly Payload Unchanged = new Payload("\"same\":true"), CheckOnly = new Payload("{\"check\":true}");

  static void Look(long now) {
    // A program nobody saw before, and the list of games is a while old: it may be a new game
    if (listed == 0 || (newProgram && now - listed > look * 20000L)) { Games.List(); listed = now; newProgram = false; known.Clear(); foreach (Proc p in procs) known[p.Pid] = ""; }
    Games.Again();
    Dictionary<uint, string> next = new Dictionary<uint, string>(known.Count + 16); galaxyOpen = false;
    List<KeyValuePair<uint, uint>> met = new List<KeyValuePair<uint, uint>>();
    IntPtr all = Win.CreateToolhelp32Snapshot(2, 0);
    if (all == new IntPtr(-1)) return;
    try {
      Win.Entry e = new Win.Entry(); e.Size = (uint)Marshal.SizeOf(typeof(Win.Entry));
      for (bool more = Win.First(all, ref e); more; more = Win.Next(all, ref e)) {
        string was; next[e.Pid] = e.Name;
        if (string.Equals(e.Name, "GalaxyClient.exe", StringComparison.OrdinalIgnoreCase)) galaxyOpen = true;
        if (e.Pid > 4 && !(known.TryGetValue(e.Pid, out was) && (was == e.Name || was == ""))) met.Add(new KeyValuePair<uint, uint>(e.Pid, e.Parent));
      }
    } finally { Win.CloseHandle(all); }
    foreach (KeyValuePair<uint, uint> x in met) { string parent; next.TryGetValue(x.Value, out parent); Meet(x.Key, parent); }
    known = next;
    if (procs.Exists(delegate(Proc p) { return !p.Window; })) Win.EnumWindows(delegate(IntPtr w, IntPtr arg) {
      uint pid;
      if (Win.IsWindowVisible(w) && Win.GetWindowThreadProcessId(w, out pid) != 0) foreach (Proc p in procs) if (p.Pid == pid) p.Window = true;
      return true;
    }, IntPtr.Zero);
    Follow(now);
  }

  /** A program that just started: kept an eye on when it is a game's. Only its path and times are asked for. */
  static void Meet(uint pid, string parent) {
    uint s; if (!Win.ProcessIdToSessionId(pid, out s) || s != session) return; // (another Windows user's)
    if (procs.Exists(delegate(Proc p) { return p.Pid == pid; })) return;
    IntPtr h = Win.OpenProcess(0x1000 | 0x100000, false, pid); // query limited information, and wait for its end
    if (h == IntPtr.Zero) return;
    StringBuilder path = new StringBuilder(1024); uint length = 1024; long born, ended, a, b;
    if (Win.QueryFullProcessImageNameW(h, 0, path, ref length) && !Games.Ignored(path.ToString()) && Win.GetProcessTimes(h, out born, out ended, out a, out b)) {
      // A rescan is rate limited. No history of paths for unrelated programs is needed.
      newProgram = true;
      Game g = Games.Of(path.ToString(), parent);
      if (g != null && (Games.Stores || (g.Store != "steam" && g.Store != "xbox"))) { procs.Add(new Proc { Handle = h, Pid = pid, Game = g, Born = FromFile(born) }); return; }
    }
    Win.CloseHandle(h);
  }

  static void Follow(long now) {
    foreach (Play p in playing) if (p.End == 0) p.End = -1; // (until a program of it is found running)
    foreach (Proc p in procs.ToArray()) {
      long end = 0, born, ended, a, b;
      if (Win.WaitForSingleObject(p.Handle, 0) == 0) {
        end = Win.GetProcessTimes(p.Handle, out born, out ended, out a, out b) ? Math.Max(p.Born, Math.Min(now, FromFile(ended))) : now;
        Win.CloseHandle(p.Handle); procs.Remove(p);
      }
      if (!p.Window) continue;
      Play play = playing.Find(delegate(Play x) { return x.Store == p.Game.Store && x.Id == p.Game.Id && x.Title == p.Game.Title; });
      if (play == null) {
        if (end != 0) continue;
        play = new Play { Store = p.Game.Store, Id = p.Game.Id, Title = p.Game.Title, Start = Math.Max(floor, Math.Min(now, p.Born)), End = -1 };
        // (this tool was started again while the game ran on: its start stays, a night asleep in between stays out)
        Play old = before.Find(delegate(Play x) { return x.Name == play.Name && p.Born <= x.Seen; });
        if (old != null) { play.Start = Math.Max(play.Start, old.Start); play.Galaxy = old.Galaxy; before.Remove(old); }
        playing.Add(play); if (Live) due = true;
      }
      if (end == 0) { play.End = 0; play.Seen = now; } else if (play.End != 0) { play.End = Math.Max(play.End, end); }
    }
    foreach (Play p in playing) {
      if (p.End == -1) p.End = p.Seen == 0 ? now : p.Seen;
      if (Library && p.Store == "gog" && galaxyOpen && File.Exists(Galaxy.File_)) p.Galaxy = true;
      if (p.Store == "epic" && galaxyEpic) p.Galaxy = true;
    }
    // over, unless it comes straight back (a game that starts itself again after a patch)
    foreach (Play p in playing.ToArray()) if (p.End > 0 && now - p.End >= look * 2000L) { playing.Remove(p); Over(p); }
    // what ran when this tool was last stopped, and doesn't any more
    foreach (Play p in before) Over(p);
    before.Clear();
  }
  static bool galaxyEpic;

  static void Over(Play p) {
    due = true;
    if (p.End - p.Start >= look * 2000L) played.Add(p); // (less than a minute is no play)
    if (played.Count > Most) played.RemoveAt(0);
    Save();
  }

  /** The PC slept: what ran before is one sitting, what runs on is the next. */
  static void Slept(long from, long now) {
    foreach (Play p in playing) {
      if (p.End != 0) continue;
      Over(new Play { Store = p.Store, Id = p.Id, Title = p.Title, Galaxy = p.Galaxy, Start = p.Start, End = from });
      p.Start = now;
    }
  }

  // ---------- telling Vestigo ----------
  static Payload Body(List<Play> over, Payload galaxy) {
    StringBuilder o = new StringBuilder("{\"pc\":");
    Json.Quote(o, SendName ? Regex.Replace(Environment.MachineName, "[^A-Za-z0-9._-]", "") : "Windows PC").Append(",\"now\":").Append(Now());
    Json.Add(o, false, "share", share);
    if (galaxy != null) o.Append(',');
    Payload data = new Payload(o.ToString());
    if (galaxy != null) data.Append(galaxy);
    if (!Timing) { data.Add("}"); return data; }
    o.Clear();
    o.Append(",\"watch\":{\"sessions\":[");
    for (int i = 0; i < over.Count; i++) One(o, i, over[i], true);
    o.Append("],\"playing\":["); int n = 0;
    if (Live) foreach (Play p in playing) if (p.End == 0) One(o, n++, p, false);
    o.Append(']');
    string user = over.Exists(OnSteam) || (Live && playing.Exists(OnSteam)) ? Games.SteamUser() ?? steamUser : null;
    if (user != null) Json.Add(o, false, "steam_user", steamUser = user);
    data.Add(o.Append("}}").ToString());
    return data;
  }
  static string steamUser; static bool OnSteam(Play p) { return p.Store == "steam"; }
  static void One(StringBuilder o, int i, Play p, bool over) {
    o.Append(i == 0 ? "{" : ",{");
    Json.Add(o, true, "store", p.Store); if (p.Id != null) Json.Add(o, false, "game", p.Id); Json.Add(o, false, "title", p.Title);
    o.Append(",\"start\":").Append(p.Start); if (over) o.Append(",\"end\":").Append(p.End);
    if (p.Galaxy) o.Append(",\"galaxy\":true");
    o.Append('}');
  }

  sealed class Answer { public int Status; public string Text; public bool Genuine; }
  static HttpWebRequest sending;
  static void CancelReport() {
    HttpWebRequest active = Interlocked.Exchange(ref sending, null);
    if (active != null) try { active.Abort(); } catch (WebException) { }
    Wake.Set();
  }
  static void Quit() {
    quit = true;
    CancelReport();
  }
  static Answer Post(Payload body, bool installing = false) {
    number = Math.Max(number + 1, Now()); if (!installing) Save(); // (a number is never used twice, even if this stops right here)
    string n = number.ToString(), sum = Hex(body.Digest());
    HttpWebRequest r = (HttpWebRequest)WebRequest.Create(server + Report);
    r.AllowWriteStreamBuffering = false; r.ContentLength = body.Length;
    r.Method = "POST"; r.ContentType = "application/json"; r.UserAgent = "Vestigo-PC-Game-Tool"; r.AllowAutoRedirect = false; r.KeepAlive = false;
    r.Timeout = r.ReadWriteTimeout = 60000; r.ServicePoint.Expect100Continue = false;
    r.Headers["Authorization"] = "Vestigo1 " + Sha("id:" + key).Substring(0, 16) + ":" + n + ":" + sum + ":" + Sign("POST", Report, n, sum);
    Interlocked.Exchange(ref sending, r);
    try {
      if (paused || quit || Interlocked.CompareExchange(ref requested, null, null) != null) throw new Problem("Report cancelled.");
      return SendReport(r, body, n);
    } finally { Interlocked.CompareExchange(ref sending, null, r); }
  }
  static Answer SendReport(HttpWebRequest r, Payload body, string n) {
    HttpWebResponse a;
    try { using (Stream s = r.GetRequestStream()) body.WriteTo(s); a = (HttpWebResponse)r.GetResponse(); }
    catch (WebException e) {
      a = e.Response as HttpWebResponse;
      if (a == null) { Exception why = e; while (why.InnerException != null) why = why.InnerException; throw new Problem("Vestigo did not answer at " + server + ". " + why.Message); }
    }
    using (a) using (Stream s = a.GetResponseStream()) {
      MemoryStream m = new MemoryStream(); byte[] part = new byte[8192]; int got;
      while (m.Length < 1000000 && (got = s.Read(part, 0, part.Length)) > 0) m.Write(part, 0, got);
      byte[] text = m.ToArray(); string hash; using (SHA256 h = SHA256.Create()) hash = Hex(h.ComputeHash(text));
      return new Answer { Status = (int)a.StatusCode, Text = Encoding.UTF8.GetString(text), Genuine = a.Headers["X-Vestigo-Signature"] == Sign("answer", n, ((int)a.StatusCode).ToString(), hash) };
    }
  }

  static void Tell(long now) {
    bool on = Live && playing.Exists(delegate(Play p) { return p.End == 0; });
    if (!(due || (!held && played.Count > 0) || now - sentAt >= look * (on ? 10000L : 20000L)) || now < tryAt) return;
    Payload galaxy = null; string sum = galaxySent, unread = "";
    if (!held && Library && File.Exists(Galaxy.File_)) {
      galaxy = Unchanged;
      // Galaxy's record is only read when it changed, and no more often than every ten minutes. What was seen goes
      // ahead of it: Vestigo then knows when the minutes it brings were played.
      string mark = Galaxy.Mark();
      if (played.Count == 0 && (whole || (mark != galaxyMark && now - readAt >= look * 20000L))) {
        galaxyMark = mark; readAt = now;
        try { pendingGalaxy = Galaxy.Read(); galaxyEpic = pendingGalaxy.Epic; }
        catch (Exception e) { pendingGalaxy = null; galaxyMark = ""; galaxy = null; unread = " GOG Galaxy's record could not be read: " + e.Message; } // (the rest still goes)
      }
      if (pendingGalaxy != null) { sum = Hex(pendingGalaxy.Digest()); if (sum != galaxySent || whole) galaxy = pendingGalaxy; else pendingGalaxy = null; }
    }
    List<Play> over = played.GetRange(0, Math.Min(200, played.Count)); bool whole_ = whole;
    // Even if Galaxy is temporarily unavailable, the server needs to know
    // that this PC stopped sharing live play. No empty library or fake scan.
    bool unavailable = !held && Library && !Timing && (galaxy == null || unread.Length > 0);
    if (unavailable) galaxy = new Payload("\"unavailable\":true");
    Payload body = held ? CheckOnly : Body(over, galaxy);
    due = false; sentAt = now;
    Answer a = null; string problem = null;
    if (paused || quit || Interlocked.CompareExchange(ref requested, null, null) != null) return;
    try { a = Post(body); } catch (Problem e) { problem = e.Message; }
    if (a == null && (paused || quit || Interlocked.CompareExchange(ref requested, null, null) != null)) return;
    // Do not leave a second, readable copy of the entire outgoing library on disk.
    if (a != null && a.Genuine && a.Status == 410) { Leave(); return; }
    if (a != null && a.Genuine && a.Status == 200) {
      failed = 0; tryAt = 0;
      if (a.Text.Contains("\"pc_paused\":true")) {
        if (!held) {
          held = true;
          Write(HoldFile, "Paused in Vestigo");
          StopTiming(now, true);
        }
        return;
      }
      if (held) {
        File.Delete(HoldFile); held = false; due = true; floor = Now(); Wake.Set();
        return;
      }
      if (unavailable) { status = "Galaxy unavailable"; return; }
      played.RemoveRange(0, over.Count);
      if (galaxy != null && galaxy == pendingGalaxy) { galaxySent = sum; pendingGalaxy = null; whole = false; }
      if (a.Text.Contains("\"send_all\":true") && !whole_) { whole = true; due = true; }
      if (whole && Library && galaxy != null && unread == "") due = true;
      status = unread == "" ? "Sent at " + DateTime.Now.ToShortTimeString() : "Galaxy not available";
      Save(); Log("Sent. " + (on ? "A game is running." : "No game is running.") + unread);
    } else {
      // kept, and tried again: soon at first, then every ten minutes
      due = true; tryAt = now + look * 1000L * Math.Min(20, 1 << Math.Min(failed++, 5));
      status = "Waiting to retry";
      Log(problem ?? Said(a));
    }
    Win.EmptyWorkingSet(Win.GetCurrentProcess());
  }
  static string Said(Answer a) {
    string error = Json.Find(a.Text, "error");
    return error != null ? "Vestigo said: " + error : server + " answered, but not as Vestigo does (code " + a.Status + "). If a sign-in page stands in front of it, use its address at home.";
  }

  /** Disconnected in Vestigo: nothing stays behind. */
  static void Leave() {
    Start("schtasks.exe", "/Delete /TN \"Vestigo PC Game Tool\" /F", Here).WaitForExit(20000);
    // (a program can't delete itself while it runs. The folder's name is fixed, so nothing of yours is in this line)
    Start("cmd.exe", "/d /c ping -n 4 127.0.0.1 >nul & rmdir /s /q pc-game-tool", Path.GetDirectoryName(Here));
    throw new OperationCanceledException(Gone);
  }
  static Process Start(string program, string line, string at) {
    return Process.Start(new ProcessStartInfo(Path.Combine(Environment.SystemDirectory, program), line) { UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = at });
  }

  static int SetUp(string to, string selected) {
    if (File.Exists(PauseFile)) throw new Problem("Paused on this PC. Resume from the tray before setting up again.");
    Options(selected);
    server = to.Trim().TrimEnd('/'); Uri u; List<string> given = new List<string>();
    using (StreamReader r = new StreamReader(Console.OpenStandardInput(), Encoding.ASCII)) for (string x; (x = r.ReadLine()) != null;) given.Add(Encoding.UTF8.GetString(Convert.FromBase64String(Regex.Replace(x, "[^A-Za-z0-9+/=]", ""))));
    string token = given.Count > 0 ? given[0].Trim() : "";
    for (int i = 1; i < given.Count; i++) Games.Extra.Add(Path.GetFullPath(given[i]));
    if (!Uri.TryCreate(server, UriKind.Absolute, out u) || (u.Scheme != "http" && u.Scheme != "https") || token == "") throw new Problem("Copy the whole line from Vestigo, under Accounts, and paste it here again.");
    if (Games.Extra.Count > 0 && Timing && !Games.Custom) Options(share + ",custom");
    key = Sha(token);
    if (Timing) Games.List();
    Payload galaxy = null;
    if (Library && !Timing && !File.Exists(Galaxy.File_)) throw new Problem("GOG Galaxy was not found. Sign in to Galaxy first, or choose a file import in Vestigo.");
    if (Library && File.Exists(Galaxy.File_)) { Console.WriteLine("Reading your play time from GOG Galaxy..."); galaxy = Galaxy.Read(); }
    Answer a = Post(Body(played, galaxy), true);
    if (a.Status == 401 || (a.Genuine && a.Status == 410)) throw new Problem("This line is not complete, or this PC was disconnected since. Make a new line in Vestigo, under Accounts.");
    if (a.Status != 200) throw new Problem(Said(a));
    if (!a.Genuine) throw new Problem("The answer from " + server + " was changed on its way here, so nothing was set up.");
    if (galaxy != null) galaxySent = Hex(galaxy.Digest());
    SaveSettings(); Save(); File.Delete(HoldFile); Log("Set up.");
    try { File.Delete(Path.Combine(Here, "last-sent.json")); } catch (IOException) { }
    foreach (Match m in Regex.Matches(a.Text, "\"platform\":\"(gog|epic)\",\"games\":(\\d+)")) Console.WriteLine("  " + (m.Groups[1].Value == "gog" ? "GOG" : "Epic") + ": " + m.Groups[2].Value + " played games from Galaxy");
    Dictionary<string, string> names = new Dictionary<string, string> { { "battlenet", "Battle.net" }, { "ea", "EA" }, { "ubisoft", "Ubisoft" }, { "riot", "Riot" }, { "amazon", "Amazon Games" }, { "rockstar", "Rockstar" }, { "gog", "GOG" }, { "epic", "Epic" }, { "folder", "other" } };
    List<string> found = new List<string>();
    foreach (KeyValuePair<string, int> x in Games.Count()) found.Add(names[x.Key] + " " + x.Value);
    if (found.Count > 0) Console.WriteLine("  Installed here: " + string.Join(", ", found.ToArray()));
    return 0;
  }

  // The menu runs on its own thread so an unavailable server cannot freeze local controls.
  static readonly AutoResetEvent Wake = new AutoResetEvent(false);
  static readonly string PauseFile = Path.Combine(Here, "paused");
  static volatile bool quit, paused;
  static volatile string status = "Starting";
  static long stopped;
  static int trayId;
  static volatile Forms.Control trayControl;
  static Action refreshTray;
  static void RefreshStatus() {
    Forms.Control control = trayControl;
    if (control == null) return;
    try { control.BeginInvoke(refreshTray); } catch (InvalidOperationException) { }
  }
  [DllImport("user32.dll")] static extern bool DestroyIcon(IntPtr icon);
  [DllImport("kernel32.dll")] static extern int GetCurrentThreadId();
  [DllImport("user32.dll")] static extern bool PostThreadMessage(int id, uint message, IntPtr w, IntPtr l);

  static Drawing.Icon Badge(bool idle) {
    using (Drawing.Bitmap bmp = new Drawing.Bitmap(32, 32))
    using (Drawing.Graphics g = Drawing.Graphics.FromImage(bmp))
    using (Drawing.Pen pen = new Drawing.Pen(idle ? Drawing.Color.LightGray : Drawing.Color.Gold, 4)) {
      g.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
      g.FillEllipse(Drawing.Brushes.MidnightBlue, 0, 0, 31, 31);
      if (idle) { g.DrawLine(pen, 12, 9, 12, 23); g.DrawLine(pen, 20, 9, 20, 23); }
      else g.DrawLines(pen, new Drawing.Point[] { new Drawing.Point(8, 9), new Drawing.Point(16, 24), new Drawing.Point(24, 9) });
      IntPtr h = bmp.GetHicon();
      try { using (Drawing.Icon i = Drawing.Icon.FromHandle(h)) return (Drawing.Icon)i.Clone(); }
      finally { DestroyIcon(h); }
    }
  }
  static void SetPaused(bool value) {
    if (value) Write(PauseFile, "Paused from the Vestigo tray menu.");
    else File.Delete(PauseFile);
    if (value) Interlocked.CompareExchange(ref stopped, Now(), 0);
    paused = value; CancelReport();
  }
  static void OpenAccounts() {
    Uri u;
    if (Uri.TryCreate(server, UriKind.Absolute, out u) && (u.Scheme == "https" || u.Scheme == "http"))
      try { Process.Start(new ProcessStartInfo(server + "/accounts") { UseShellExecute = true }); }
      catch (Exception e) { Log(e.Message); }
  }
  static void ApplySharing(string next, long now) {
    bool timing = Timing, stores = Games.Stores, custom = Games.Custom, folders = Games.Folders;
    Options(next);
    try {
      SaveSettings();
      if (timing != Timing || stores != Games.Stores || folders != Games.Folders || custom != Games.Custom) {
        StopTiming(now); floor = now;
        played.RemoveAll(delegate(Play p) {
          return !Timing || (!Games.Stores && (p.Store == "steam" || p.Store == "xbox")) ||
            (p.Store == "folder" && ((folders && !Games.Folders) || (custom && !Games.Custom)));
        });
      }
      if (!Library) { whole = false; pendingGalaxy = null; galaxyEpic = false; }
      else { galaxyMark = ""; readAt = 0; }
      due = true; tryAt = 0; Save();
    } catch (Exception e) {
      paused = true;
      Log("Sharing could not be saved. " + e.Message);
      Forms.MessageBox.Show("Tracking stopped. Check last-run.txt and set up again.", "Vestigo");
      quit = true;
    }
  }
  static void Choice(Forms.MenuItem group, string flag, string label, bool requiresTiming) {
    Forms.MenuItem item = group.MenuItems.Add(label);
    group.Popup += delegate {
      HashSet<string> enabled = new HashSet<string>(share.Split(','));
      item.Checked = enabled.Contains(flag);
      item.Enabled = Interlocked.CompareExchange(ref requested, null, null) == null && (!requiresTiming || enabled.Contains("pcgames"));
    };
    item.Click += delegate {
      List<string> enabled = new List<string>(share.Split(','));
      bool removing = enabled.Remove(flag);
      if (!removing) enabled.Add(flag);
      if (!enabled.Contains("galaxy") && !enabled.Contains("pcgames")) {
        Forms.MessageBox.Show("Choose another source first, or use Pause tracking to stop everything.", "Vestigo");
        return;
      }
      if (!enabled.Contains("pcgames")) {
        enabled.Remove("live"); enabled.Remove("stores"); enabled.Remove("folders"); enabled.Remove("custom");
      }
      if (!removing && flag == "pcgames" && Forms.MessageBox.Show("Check running programs on this PC every 30 seconds and send finished game sessions to " + new Uri(server).Authority + "?", "Turn on game detection?", Forms.MessageBoxButtons.OKCancel) != Forms.DialogResult.OK) return;
      if (removing && (requiresTiming && flag != "live" || flag == "pcgames") && Forms.MessageBox.Show("Unsent sessions for the games you turn off will be discarded. Saved games in Vestigo will stay.", "Change game tracking?", Forms.MessageBoxButtons.OKCancel) != Forms.DialogResult.OK) return;
      Interlocked.Exchange(ref requested, string.Join(",", enabled.ToArray())); CancelReport();
    };
  }
  static void Tray() {
    try {
      using (Forms.Control control = new Forms.Control())
      using (Forms.NotifyIcon icon = new Forms.NotifyIcon())
      using (Forms.ContextMenu menu = new Forms.ContextMenu())
      using (Drawing.Icon active = Badge(false))
      using (Drawing.Icon idle = Badge(true)) {
        trayId = GetCurrentThreadId();
        // Marshal changes to the tray's UI thread only when state changes. No UI timer.
        control.CreateControl();
        Forms.MenuItem state = menu.MenuItems.Add("Vestigo"); state.Enabled = false;
        menu.MenuItems.Add("Open Vestigo accounts", delegate { OpenAccounts(); });
        menu.MenuItems.Add("What leaves this PC?", delegate {
          string options = "," + share + ",";
          string summary = "Reports go to " + new Uri(server).Authority + ".\n\n";
          if (options.Contains(",galaxy,")) summary += "Galaxy sends GOG and Epic game IDs, titles, play totals, last play and your Galaxy profile number.\n\n";
          if (options.Contains(",pcgames,")) summary += "Every 30 seconds Vestigo checks running programs on this PC. Recognized games send titles, IDs, stores and session times. " +
            (options.Contains(",live,") ? "Live play is on." : "Live play is off.") + "\n\n";
          else summary += "Running game detection is off.\n\n";
          if (options.Contains(",stores,")) summary += "Steam and Xbox timing includes your Steam ID.\n";
          if (options.Contains(",folders,") || options.Contains(",custom,")) summary += "A game folder name can become its title.\n";
          summary += (options.Contains(",name,") ? "Your PC name is shared." : "Your PC name stays here.") +
            " Settings are included. Program paths stay here.\n\nPause here to stop checks, including contact with Vestigo. Launcher totals can catch up after you resume.";
          Forms.MessageBox.Show(summary, "Vestigo PC Game Tool (alpha)");
        });
        Forms.MenuItem details = menu.MenuItems.Add("Sharing settings");
        details.MenuItems.Add(new Uri(server).Authority.Replace("&", "&&")).Enabled = false;
        details.MenuItems.Add("-");
        Choice(details, "galaxy", "GOG and Epic hours from Galaxy", false);
        Choice(details, "pcgames", "Detect games and send sessions", false);
        Choice(details, "live", "Show live play", true);
        Choice(details, "stores", "Time Steam and Xbox (includes Steam ID)", true);
        Choice(details, "folders", "Check Games folders and Windows games", true);
        if (Games.Extra.Count > 0) Choice(details, "custom", "Check my extra games folder", true);
        Choice(details, "name", "Share this PC's real name", false);
        menu.MenuItems.Add("-");
        Forms.MenuItem pause = menu.MenuItems.Add("Pause");
        Action update = delegate {
          Drawing.Icon badge = paused || held ? idle : active;
          if (icon.Icon != badge) icon.Icon = badge;
          string mode = paused ? "paused here" : held ? "paused in Accounts" : Timing ? (Live ? "live play" : "sessions") : "Galaxy only";
          string tip = "Vestigo (alpha) - " + mode + (paused || held ? "" : " - " + status);
          icon.Text = tip.Length > 63 ? tip.Substring(0, 63) : tip;
          state.Text = paused ? "Paused on this PC" : held ? "Paused in Vestigo accounts" : "Vestigo (alpha) - " + status;
          pause.Text = paused ? (held ? "Resume local checks" : "Resume tracking") : "Pause tracking";
        };
        pause.Click += delegate {
          try { SetPaused(!paused); update(); }
          catch (Exception e) { Forms.MessageBox.Show(e.Message, "Could not change tracking"); }
        };
        menu.MenuItems.Add("Quit until next sign-in", delegate { Quit(); });
        menu.Popup += delegate { update(); };
        icon.ContextMenu = menu; control.ContextMenu = menu;
        icon.DoubleClick += delegate { OpenAccounts(); };
        refreshTray = update; trayControl = control;
        update(); icon.Visible = true;
        if (!quit) Forms.Application.Run();
        icon.Visible = false;
      }
    } catch (Exception e) { Log("Tray unavailable. Tracking stopped. " + e.Message); }
    finally { trayControl = null; Quit(); }
  }

  // Cut sessions at the pause, forget open handles and never backdate a resumed game to its launch.
  static void StopTiming(long at, bool discard = false) {
    foreach (Proc p in procs) Win.CloseHandle(p.Handle);
    procs.Clear(); known.Clear(); Games.Clear(); before.Clear(); steamUser = null;
    pendingGalaxy = null;
    if (discard) { playing.Clear(); played.Clear(); }
    foreach (Play p in playing) {
      p.End = p.End > 0 ? Math.Min(p.End, at) : at;
      if (p.End - p.Start >= look * 2000L) played.Add(p);
    }
    playing.Clear();
    if (played.Count > Most) played.RemoveRange(0, played.Count - Most);
    Save();
    looked = 0; listed = 0;
  }

  static int Main(string[] args) {
    try { Win.SetDefaultDllDirectories(0x800); } catch (EntryPointNotFoundException) { } catch (DllNotFoundException) { } // only Windows' own libraries
    if (ServicePointManager.SecurityProtocol != 0) ServicePointManager.SecurityProtocol = (SecurityProtocolType)3072; // TLS 1.2, where Windows doesn't choose by itself
    if (args.Length == 3 && args[0] == "--setup") {
      Console.SetOut(new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false)) { AutoFlush = true });
      try { return SetUp(args[1], args[2]); } catch (Exception e) { Console.WriteLine("! " + e.Message); return 1; }
    }
    bool first;
    using (Mutex one = new Mutex(true, "Local\\VestigoPCGameTool", out first)) {
      if (!first) return 0;
      try { LoadSettings(); Load(); } catch (Exception e) { Log("The settings could not be read. Paste a new line from Vestigo. " + e.Message); return 1; }
      Win.ProcessIdToSessionId((uint)Process.GetCurrentProcess().Id, out session);
      paused = File.Exists(PauseFile); held = File.Exists(HoldFile);
      if (!File.Exists(StateFile) || (playing.Count == 0 && before.Count == 0)) floor = Now();
      Thread tray = new Thread(Tray); tray.SetApartmentState(ApartmentState.STA); tray.IsBackground = true; tray.Start();
      try {
        while (!quit) {
          string was = status, shared = share; bool wasHeld = held;
          try {
            long now = Now(), boundary = Interlocked.Exchange(ref stopped, 0);
            if (boundary > 0) { StopTiming(boundary); floor = now; due = true; }
            string next = Interlocked.Exchange(ref requested, null);
            if (next != null && next != share) ApplySharing(next, now);
            if (quit) break;
            if (paused) { Wake.WaitOne(); floor = Now(); due = true; continue; }
            if (!held && Timing) {
              if (looked != 0 && now - looked > look * 1000L + 180000) Slept(looked, now);
              looked = now; Look(now);
              if (playing.Count > 0 && now - savedAt >= look * 2000L) Save();
            }
            if (!paused && !quit) Tell(now);
            looked = Now();
          } catch (OperationCanceledException) { return 0; }
          catch (Exception e) { status = "Check last-run.txt"; Log(e.Message); }
          if (was != status || shared != share || held != wasHeld) RefreshStatus();
          if (!quit) Wake.WaitOne(look * (held || !Timing ? 20000 : 1000));
        }
        long stop = Interlocked.Exchange(ref stopped, 0);
        StopTiming(stop > 0 ? stop : Now());
        return 0;
      } finally {
        quit = true;
        if (trayId != 0) PostThreadMessage(trayId, 0x0012, IntPtr.Zero, IntPtr.Zero);
        tray.Join(2000);
      }
    }
  }
}
'@

function Stop-Helper {
  Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue | Stop-ScheduledTask
  Get-Process -Name 'VestigoPCGameTool' -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $Exe } | ForEach-Object { try { $_.Kill(); [void]$_.WaitForExit(10000) } catch { } }
}

function Remove-Helper {
  Stop-Helper
  Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue | Unregister-ScheduledTask -Confirm:$false
  if (Test-Path -LiteralPath $Home_) { Remove-Item -LiteralPath $Home_ -Recurse -Force }
}

function New-Helper {
  $compiler = Join-Path $env:SystemRoot 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
  if (-not (Test-Path -LiteralPath $compiler)) { $compiler = Join-Path $env:SystemRoot 'Microsoft.NET\Framework\v4.0.30319\csc.exe' }
  if (-not (Test-Path -LiteralPath $compiler)) { throw 'This Windows has no .NET Framework 4. Turn it on under "Turn Windows features on or off", then paste the line again.' }
  [void](New-Item -ItemType Directory -Path $Home_ -Force)
  $code = Join-Path $Home_ 'VestigoPCGameTool.cs'
  [IO.File]::WriteAllText($code, $Source)
  [IO.File]::WriteAllText("$Exe.config", '<configuration><startup><supportedRuntime version="v4.0"/></startup><runtime><gcConcurrent enabled="false"/><AppContextSwitchOverrides value="Switch.System.Net.DontEnableSystemDefaultTlsVersions=false;Switch.System.Net.DontEnableSchUseStrongCrypto=false"/></runtime></configuration>')
  $said = & $compiler /nologo /target:winexe /optimize+ /warn:0 /r:System.dll /r:System.Core.dll /r:System.Security.dll /r:System.Windows.Forms.dll /r:System.Drawing.dll "/out:$Exe" $code
  if ($LASTEXITCODE -ne 0) { throw "Vestigo PC Game Tool could not be made: $said" }
}

function Set-Helper {
  # (the key goes in by the program's input, where no list of running programs shows it)
  $start = New-Object Diagnostics.ProcessStartInfo -ArgumentList $Exe, "--setup `"$Server`" $Share"
  $start.UseShellExecute = $false; $start.CreateNoWindow = $true; $start.RedirectStandardInput = $true; $start.RedirectStandardOutput = $true
  $start.StandardOutputEncoding = New-Object Text.UTF8Encoding -ArgumentList $false
  try { $p = [Diagnostics.Process]::Start($start) } catch {
    throw "Windows did not let Vestigo PC Game Tool start. If Smart App Control is on (Windows Security, App & browser control), it blocks every program without a paid signature, this one too. $($_.Exception.InnerException.Message)"
  }
  foreach ($x in @($Key) + @($Folder)) { if ($x) { $p.StandardInput.WriteLine([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($x))) } }
  $p.StandardInput.Close()
  while ($null -ne ($line = $p.StandardOutput.ReadLine())) { if ($line.StartsWith('! ')) { Write-Warning $line.Substring(2) } else { Write-Host $line } }
  $p.WaitForExit()
  return $p.ExitCode -eq 0
}

function Start-Helper {
  # Start for this user on sign-in. Quitting from the tray must last for this session.
  $action = New-ScheduledTaskAction -Execute $Exe -WorkingDirectory $Home_
  $trigger = New-ScheduledTaskTrigger -AtLogOn -User ([Security.Principal.WindowsIdentity]::GetCurrent().Name)
  $options = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit ([TimeSpan]::Zero)
  $about = 'Syncs the game activity you selected with Vestigo. Use the tray icon to pause or quit.'
  [void](Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $options -Description $about -Force)
  # (Windows leaves a start out while it still counts the one just stopped as running)
  foreach ($try in 1..20) {
    Start-ScheduledTask -TaskName $TaskName
    Start-Sleep -Milliseconds 500
    if (Get-Process -Name 'VestigoPCGameTool' -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $Exe }) { return }
  }
}

if ($Remove) {
  Remove-Helper
  Write-Host 'Vestigo PC Game Tool is gone from this PC. What it sent stays in Vestigo.'
  return
}
# Opening the downloaded script on its own. The file contains no server address,
# folders or key. Never evaluate pasted text or pass the code on a command line.
$Downloaded = -not $PSBoundParameters.Count
if ($Downloaded) {
  Write-Host 'Vestigo PC Game Tool (alpha) for this Windows PC'
  Write-Host 'Open your Vestigo server in a browser on this PC. In Accounts, copy your private setup code.'
  $secret = Read-Host 'Paste your private setup code' -AsSecureString
  try {
    $inputCode = [System.Net.NetworkCredential]::new('', $secret).Password.Trim()
    if ($inputCode.Length -gt 16384 -or $inputCode -cnotmatch '^VestigoPC1\.([A-Za-z0-9+/]+=*)$') { throw 'code' }
    $setup = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($inputCode.Substring(11))) | ConvertFrom-Json
    if ($setup -isnot [PSCustomObject] -or $setup.server -isnot [string] -or $setup.token -isnot [string] -or
        $setup.share -isnot [string] -or $setup.folder -isnot [string] -or $setup.hash -isnot [string]) { throw 'fields' }
    $Server = $setup.server
    $uri = [Uri]$Server
    if (-not $uri.IsAbsoluteUri -or $Server -cnotmatch '^https?://(?:[a-zA-Z0-9._-]+|\[[0-9a-f:]+\])(?::[0-9]+)?$' -or
        $uri.GetLeftPart([UriPartial]::Authority) -ne $Server) { throw 'address' }
    if ($setup.token -cnotmatch '^[A-Za-z0-9_-]{32,80}$' -or $setup.share -cnotmatch '^(galaxy|pcgames)(,(galaxy|pcgames|live|stores|folders|name))*$') { throw 'settings' }
    $Key = $setup.token
    $Share = $setup.share
    if ($setup.folder) {
      $dir = [Uri]::UnescapeDataString($setup.folder)
      if ($dir -notmatch '^[a-z]:[\\/]' -or $dir -match '[\x00-\x1f"*?<>|]' -or $Share.Split(',') -notcontains 'pcgames') { throw 'folder' }
      $Folder = @($dir)
    }
  } catch {
    Write-Warning 'Setup code or folder not recognized. Copy a fresh Windows setup code in Accounts. Use a local drive for a games folder.'
    [void](Read-Host 'Press Enter to close')
    return
  } finally { $secret.Dispose(); $inputCode = $null }
  # Use the same built-in .NET digest as the command installer. Get-FileHash
  # may be missing in Windows PowerShell launched from another shell.
  $digest = [System.Security.Cryptography.SHA256]::Create()
  try {
    $fileHash = if ($PSCommandPath) {
      [BitConverter]::ToString($digest.ComputeHash([IO.File]::ReadAllBytes($PSCommandPath))).Replace('-', '')
    }
  } finally { $digest.Dispose() }
  if (-not $fileHash -or $fileHash -ne $setup.hash) {
    Write-Warning 'This download does not match your setup code. Download the current file from Accounts and try again.'
    [void](Read-Host 'Press Enter to close')
    return
  }
  Write-Host "Send game activity to $Server"
  if ($uri.Scheme -eq 'http') { Write-Warning 'This connection is unencrypted. Only continue on a trusted private network.' }
  if ($uri.IsLoopback) { Write-Warning 'This address points to this gaming PC. If your server runs elsewhere, cancel and open its network address in your browser.' }
  $labels = @{galaxy='GOG and Epic history';pcgames='PC game sessions';live='live play';stores='Steam and Xbox timing';folders='games folder detection';name='computer name'}
  Write-Host ('Sharing: ' + (($Share.Split(',') | ForEach-Object { $labels[$_] }) -join ', '))
  if ($Folder) { Write-Host "Extra games folder: $Folder" }
  Write-Host 'Starts at Windows sign-in. Pause or quit from the tray.'
  if ((Read-Host 'Install for this Windows user? Type Y to continue') -ne 'Y') { return }
}
$Server = "$Server".Trim().TrimEnd('/')
if ($Key -eq 'prompt') {
  Write-Host "Vestigo PC Game Tool (alpha) - $Server"
  Write-Host "Sharing options: $Share. Press Ctrl+C to cancel."
  $secret = Read-Host 'Paste your private setup key from Vestigo' -AsSecureString
  $Key = [System.Net.NetworkCredential]::new('', $secret).Password.Trim()
  $secret.Dispose()
}
if ($Server -notmatch '^https?://[^\s/"]+[^\s"]*$' -or -not $Key) { Write-Warning 'Copy the whole line from Vestigo, under Accounts, and paste it here again.'; return }
function Test-PendingPlay {
  $state = Join-Path $Home_ 'state.txt'
  if (Test-Path -LiteralPath $state) {
    foreach ($row in [IO.File]::ReadLines($state)) {
      if ($row -match '^(played|playing)\t') { return $true }
    }
  }
  return $false
}

$had = Test-Path -LiteralPath (Join-Path $Home_ 'settings.txt')
# An installer starts with a new identity and empty state. Never silently
# erase offline sessions or transfer the old player's games to a new library.
$discard = Test-PendingPlay
if ($discard) {
  Write-Warning 'This PC still has unsent or unfinished play. Replacing the tracker will discard it.'
  Write-Host 'To keep your play, press Enter. Finish your game and wait for the current tracker to sync, then try again.'
  if ((Read-Host 'Only type DISCARD if you want to lose the pending play') -cne 'DISCARD') { return }
}
try {
  Stop-Helper
  # The tray may have saved a session between the first check and stopping.
  if (-not $discard -and (Test-PendingPlay)) {
    Write-Warning 'New play is waiting to sync. Setup stopped to keep it safe. Try again after it syncs.'
    if ($had) { Start-Helper }
    return
  }
  New-Helper
  if (Set-Helper) {
    Start-Helper
    Write-Host 'Done. Right-click the Vestigo tray icon to pause or quit. You can close this window.' -ForegroundColor Green
  } elseif ($had) { Start-Helper } else { Remove-Helper }
} catch {
  Write-Warning $_.Exception.Message
  if (-not $had) { try { Remove-Helper } catch { } }
}
if ($Downloaded) { [void](Read-Host 'Press Enter to close') }
