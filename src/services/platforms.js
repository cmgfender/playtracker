// Platform families: which names in a file, an export or an account describe the same play.
//
// A row from a file says "Switch", "PS5" or "Xbox One"; an account says nintendo, psn or xbox. Play
// on one family can be in the account's total (a PS4 row and the PSN account; an Xbox 360 row and
// the Xbox account, which lists 360 titles), play on another never is (a PS2 at release and the PSN
// account: PSN never reported PS2 play). Matching by family is what lets an import and a sync
// count the same play once, in whichever order they arrive.
import { playedOn, PLAYED_ON } from './playedon.js';

const FAMILY = [
  ['pc', /^(steam|pc|windows|win(dows)?-?1[01]|guildwars2|steam-deck|steamdeck)$/],
  ['xbox', /^(xbox|xone|xbox-?one|xbox-?360|xbox-?series(-?x)?(-?s)?|xbox-?series-?x-?s|xbone|xb1|xsx|x360)$/],
  ['nintendo', /^(nintendo|switch|switch-?2|nintendo-?switch(-?2)?|ns|nsw)$/],
  ['psn', /^(psn|ps3|ps4|ps5|ps-?vita|vita|psvr2?|playstation(-?network)?|playstation-?[345]|playstation-?vita)$/],
];
const slug = (p) => String(p || '').toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** The family of a platform name (pc, xbox, nintendo, psn), or the name itself when it has none. */
export function familyOf(platform) {
  const s = slug(platform);
  for (const [fam, re] of FAMILY) if (re.test(s)) return fam;
  return s;
}

/** Accounts that hold games of many consoles, each copy naming its own (meta.device). */
export const MANY_CONSOLES = new Set(['retroachievements', 'romm', 'zaparoo', 'muos']);
/** SQL: a copy's meta when its platform is one of those (elsewhere it can be large and says nothing here). */
export const CONSOLE_META = `CASE WHEN e.platform IN (${[...MANY_CONSOLES].map((p) => `'${p}'`).join(', ')}) THEN e.meta END meta`;

/** Services other apps (Vestigo too, for RomM and Questarr) report play to: the same sitting can be in another copy here. */
export const RETELLS = new Set(['romm', 'questarr', 'activitywatch', 'gamescrobbler', 'rescuetime', 'homeassistant', 'zaparoo', 'muos', 'tachi', 'pcgames']);

/**
 * The family of a copy. RetroAchievements and RomM are services for many consoles: their SNES game
 * is the same play as a file's SNES row, so a copy of theirs goes by the console it names.
 */
export function copyFamily(platform, meta) {
  if (!MANY_CONSOLES.has(platform)) return familyOf(platform);
  let m = meta;
  if (typeof m === 'string') { try { m = JSON.parse(m); } catch { m = null; } }
  return m?.device ? familyOf(playedOn(m.device).platform) : platform;
}

/**
 * A platform name from a file as one key (ENGINE-4): "Xbox 360", "X360" and "xbox360" are all x360,
 * "PS4" and "PlayStation 4" are ps4, so one console is one console in Legends and Lifetime. Only a
 * name the playthrough list knows, and only within its own family: "PlayStation" (PSN) never becomes
 * the PS1, "nintendo" never the NES, and service ids (steam, xbox, psn, manual, import) stay as they are.
 */
export function canonicalPlatform(text) {
  const s = String(text || '').toLowerCase().replace(/[^a-z0-9_-]+/g, '-').slice(0, 32);
  if (!s || NO_PLATFORM.has(s) || s === 'manual' || s === 'custom') return s;
  const key = playedOn(text).platform;
  if (!PLAYED_ON[key] || key === 'other' || key === s) return s;
  if (familyOf(key) === familyOf(s)) return key;
  // a console no account syncs, by any of its names ("Super Nintendo", "Sega Genesis", "Mega Drive"): the
  // names above are an account's, and a computer or a phone is not one machine
  return FAMILIES.has(familyOf(s)) || NOT_ONE.has(key) ? s : key;
}
const FAMILIES = new Set(FAMILY.map(([fam]) => fam));
const NOT_ONE = new Set(['pc', 'mac', 'mobile', 'steam', 'xbox']);

/** Changes whenever a console gains a name: a library is then read again once (repairPlatforms). */
export const PLATFORM_NAMES = 1;
/**
 * Copies stored under a name Vestigo did not know as a console then ("super-nintendo", "segagamegear")
 * take the console's own key, so one console is one platform in charts, filters and eras. No total and no
 * date changes. A copy whose key is taken by the same game's other spelling stays (merging is your choice).
 */
export function repairPlatforms(db) {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'platform_names'").get();
  if (row && Number(row.value) === PLATFORM_NAMES) return 0;
  const names = db.prepare('SELECT DISTINCT platform FROM entries WHERE account_id IS NULL').all().map((r) => r.platform)
    .filter((p) => p && !Object.hasOwn(PLAYED_ON, p));
  const taken = db.prepare('SELECT 1 FROM entries WHERE account_id IS NULL AND platform = ? AND ext_id = ?');
  const set = db.prepare('UPDATE entries SET platform = ? WHERE id = ?');
  const moved = new Map(); // entry id -> [its old name, the console]
  for (const p of names) {
    for (const e of db.prepare('SELECT id, ext_id, meta FROM entries WHERE account_id IS NULL AND platform = ?').all(p)) {
      // (a playthrough keeps the name as you typed it; its key was cut to 24 letters, a file's to 32)
      let typed = null;
      if (e.ext_id.startsWith('playthrough:')) { try { typed = JSON.parse(e.meta || '{}').played_on; } catch { /* as stored */ } }
      const name = typeof typed === 'string' && typed ? typed : p.length >= 32 ? CUT[p] || p : p;
      const key = typed ? playedOn(name).platform : canonicalPlatform(name);
      if (key === p || !Object.hasOwn(PLAYED_ON, key) || key === 'other' || taken.get(key, e.ext_id)) continue;
      set.run(key, e.id); // (the day and hour rollups follow: db.js migration 25)
      moved.set(e.id, [p, key]);
    }
  }
  renameInJournal(db, moved);
  db.prepare("INSERT INTO settings(key, value) VALUES ('platform_names', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(String(PLATFORM_NAMES));
  return moved.size;
}
/** What Undo compares and puts back names the console the same way, so a change made before can still be undone. */
function renameInJournal(db, moved) {
  if (!moved.size) return;
  const walk = (v) => {
    if (!v || typeof v !== 'object') return false;
    let hit = false;
    const to = Array.isArray(v) ? null : moved.get(v.id);
    if (to && v.platform === to[0] && 'ext_id' in v) { v.platform = to[1]; hit = true; }
    for (const x of Object.values(v)) if (walk(x)) hit = true;
    return hit;
  };
  const save = db.prepare('UPDATE changes SET data = ? WHERE id = ?');
  for (const { id, data } of db.prepare('SELECT id, data FROM changes').all()) {
    let d;
    try { d = JSON.parse(data); } catch { continue; }
    if (walk(d)) save.run(JSON.stringify(d), id);
  }
}
/** Long names as a file's platform was stored: cut to 32 letters. */
const CUT = Object.fromEntries(['Super Nintendo Entertainment System', 'Super Nintendo Entertainment System (SNES)', 'Nintendo Entertainment System (NES)', 'Nintendo - Nintendo Entertainment System',
  'Nintendo - Super Nintendo Entertainment System', 'NEC - PC Engine CD - TurboGrafx-CD', 'NEC - PC Engine - TurboGrafx 16', 'NEC - PC Engine SuperGrafx', 'Nintendo - Family Computer Disk System'].map((n) => [n.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').slice(0, 32), n]));

/** Platform names a file uses when it says nothing about where the game was played. */
export const NO_PLATFORM = new Set(['', 'import', 'csv', 'json', 'unknown', 'other', 'gametrack', 'yamtrack']);

/**
 * Remember that a file and an account both gave hours for one copy and they differ: counted as
 * the most either says until you answer "Same play?" (hist.same_play: { imported_min, platform_min,
 * from, at }). Nothing is decided for you: the question stays until you answer it.
 */
export function markSamePlay(db, entryId, { importedMin, platformMin, from = null, at = Date.now(), fileAdjustment = 0 }) {
  const a = Math.round(importedMin || 0); const b = Math.round(platformMin || 0);
  if (a <= 0 || b < 0 || Math.abs(a - b) <= Math.max(30, 0.05 * Math.max(a, b))) return false;
  const row = db.prepare('SELECT hist FROM entries WHERE id = ?').get(entryId);
  if (!row) return false;
  const h = JSON.parse(row.hist || '{}');
  if (h.same_play?.answered) return false;
  const edit = fileAdjustment || h.same_play?.file_adjustment;
  h.same_play = { imported_min: a, platform_min: b, ...(from ? { from } : {}), ...(edit ? { file_adjustment: edit } : {}), at };
  db.prepare('UPDATE entries SET hist = ? WHERE id = ?').run(JSON.stringify(h), entryId);
  return true;
}

// Older releases kept the decision on the account, which can disappear
// on unlink. Recover the precise copy created by that answer while its
// change is still available. Restoring a backup leaves its journal behind.
// Look up each saved decision by primary key. A library can have tens
// of thousands of imports, most of which never had this question.
export function rememberSeparatePlays(db, source = db) {
  const changes = source.prepare("SELECT data FROM changes WHERE kind = 'same_play'");
  const find = db.prepare('SELECT hist FROM entries WHERE id = ? AND account_id IS NULL AND platform = ? AND ext_id = ? AND first_seen_at = ?');
  const mark = db.prepare('UPDATE entries SET hist = ? WHERE id = ? AND hist = ?');
  for (const { data } of changes.iterate()) {
    let saved;
    try { saved = JSON.parse(data)?.entries; } catch { continue; }
    if (!Array.isArray(saved?.before) || !Array.isArray(saved.after)) continue;
    // Require both the explicit answer and a newly created import. Ignore
    // incomplete records rather than inferring a choice from a shared name.
    const answered = saved.after.some(e => {
      try { return JSON.parse(e?.hist)?.same_play?.answered === 'separate'; } catch { return false; }
    });
    if (!answered) continue;
    for (const row of saved.after) {
      if (row?.account_id !== null || typeof row.ext_id !== 'string' || !row.ext_id.startsWith('import:')
          || typeof row.platform !== 'string' || !Number.isSafeInteger(row.id) || !Number.isSafeInteger(row.first_seen_at)
          || saved.before.some(old => old?.id === row.id)) continue;
      const entry = find.get(row.id, row.platform, row.ext_id, row.first_seen_at);
      if (!entry) continue;
      let h;
      try { h = JSON.parse(entry.hist); } catch { continue; }
      if (!h || typeof h !== 'object' || Array.isArray(h) || Object.hasOwn(h, 'separate_play')) continue;
      h.separate_play = true;
      mark.run(JSON.stringify(h), row.id, entry.hist);
    }
  }
}

// Both the game page and the write use the same totals. A correction
// stays with its original copy if the file and account are separated.
export function samePlayReview(db, entry, hist) {
  const sp = hist.same_play;
  const snapshot = db.prepare('SELECT playtime_min FROM snapshots WHERE entry_id = ? ORDER BY taken_at DESC, id DESC LIMIT 1').get(entry.id);
  const platform = Math.max(sp.platform_min || 0, snapshot?.playtime_min || 0);
  const fileEdit = sp.file_adjustment || 0;
  const accountEdit = (hist.library_adjustment || 0) - fileEdit;
  const recorded = entry.playtime_min - entry.baseline_min;
  const account = Math.max(recorded, fileEdit ? platform + accountEdit : Math.min(entry.playtime_min, platform + accountEdit));
  const file = Math.max(0, sp.imported_min + fileEdit);
  const version = JSON.stringify([entry.game_id, entry.id, entry.account_id, entry.platform, entry.excluded,
    entry.playtime_min, recorded, platform, sp.imported_min, sp.from, fileEdit, accountEdit, sp.at]);
  return { version, platform_min: platform, account_min: account, file_min: file, keep_min: entry.playtime_min };
}

/**
 * Whether a file's hours are more than an account reports for the same play, beyond rounding (a
 * spreadsheet's "15 h" for Steam's 14 h 40 min): only then do they count instead of the account's.
 */
export const beyondRounding = (fileMin, accountMin) => fileMin - accountMin > Math.max(60, 0.05 * Math.max(fileMin, accountMin));
