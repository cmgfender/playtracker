// Platform families: which names in a file, an export or an account describe the same play.
//
// A row from a file says "Switch", "PS5" or "Xbox One"; an account says nintendo, psn or xbox. Play
// on one family can be in the account's total (a PS4 row and the PSN account; an Xbox 360 row and
// the Xbox account, which lists 360 titles), play on another never is (a PS2 at release and the PSN
// account: PSN never reported PS2 play). Matching by family is what lets an import and a sync
// count the same play once, in whichever order they arrive.
const FAMILY = [
  ['pc', /^(steam|pc|windows|win(dows)?-?1[01]|steam-deck|steamdeck)$/],
  ['xbox', /^(xbox|xbox-?one|xbox-?360|xbox-?series(-?x)?(-?s)?|xbox-?series-?x-?s|xbone|xb1|xsx|x360|xone)$/],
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

/** Platform names a file uses when it says nothing about where the game was played. */
export const NO_PLATFORM = new Set(['', 'import', 'csv', 'json', 'unknown', 'other', 'gametrack', 'yamtrack']);

/**
 * Remember that a file and an account both gave hours for one copy and they differ: counted as
 * the most either says until you answer "Same play?" (hist.same_play: { imported_min, platform_min,
 * from, at }). Nothing is decided for you: the question stays until you answer it.
 */
export function markSamePlay(db, entryId, { importedMin, platformMin, from = null, at = Date.now() }) {
  const a = Math.round(importedMin || 0); const b = Math.round(platformMin || 0);
  if (a <= 0 || b < 0 || Math.abs(a - b) <= Math.max(30, 0.05 * Math.max(a, b))) return false;
  const row = db.prepare('SELECT hist FROM entries WHERE id = ?').get(entryId);
  if (!row) return false;
  const h = JSON.parse(row.hist || '{}');
  if (h.same_play?.answered) return false;
  h.same_play = { imported_min: a, platform_min: b, ...(from ? { from } : {}), at };
  db.prepare('UPDATE entries SET hist = ? WHERE id = ?').run(JSON.stringify(h), entryId);
  return true;
}

/**
 * Whether a file's hours are more than an account reports for the same play, beyond rounding (a
 * spreadsheet's "15 h" for Steam's 14 h 40 min): only then do they count instead of the account's.
 */
export const beyondRounding = (fileMin, accountMin) => fileMin - accountMin > Math.max(60, 0.05 * Math.max(fileMin, accountMin));
