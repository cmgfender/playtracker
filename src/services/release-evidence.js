// A title can have one IGDB match but several generations of play. This module
// deals in calendar days (not instants) until the user's local chart is built.
import { PLAYED_ON, playedOn } from './playedon.js';
import { copyConsoles, gameConsoles } from './legends/consoles.js';
import { canonicalPlatform } from './platforms.js';
import { normalizeTitle } from './titles.js';
import { catalog, yearless, VERSION_KINDS } from './franchises/catalog.js';
import { hardwareYears, splitSystem } from './franchises/parts.js';
import { launchDay, shelfGame } from './release-catalog.js';
export { launchDay };
const identity = title => normalizeTitle(yearless(splitSystem(title || '').name));

export const calendarDay = ms => new Date(ms).toISOString().slice(0,10);
export const localDay = day => {
  const [y,m,d] = day.split('-').map(Number);
  return new Date(y,m-1,d).getTime();
};
// Play in a game's launch year starts on its launch day. A game out in November leaves the year too
// few days for the hours, so the play runs on into the next: two days for each hour, two years
// at most. (public/memories.js says the same to the page.)
export function launchPlayEnd(start, minutes, yearEnd) {
  if (!(minutes > 0)) return yearEnd;
  const d = new Date(start);
  d.setDate(d.getDate() + Math.min(730, Math.ceil(minutes / 30)));
  return Math.max(yearEnd, d.getTime() - 1);
}
/**
 * When a copy's release_at says it came out. Hours worked out from achievements carry IGDB's date, a
 * calendar day at midnight UTC: read as a local time it is the evening before in the Americas, and a
 * game out on New Year's Day is a year early. It is that day at noon here; a store's date stays as it is.
 */
export const releasedAt = stamp => stamp % 86400000 === 0 ? localDay(calendarDay(stamp)) + 43200000 : stamp;
export const originalPlay = m => m?.release === 'original' || typeof m?.release?.title === 'string';
const networks = {psn:'PlayStation Network',nintendo:'Nintendo Switch family'};
export function copyLabel(platform) {
  return PLAYED_ON[platform] || networks[platform];
}
export function checkupPlatform(e) {
  return copyLabel(copyPlatform(e)) || ({manual:'Manual',custom:e.account_id == null ? 'Import' : 'Custom tracker'})[e.platform] || e.platform;
}
export function copyPlatform(e, m = JSON.parse(e.meta || '{}')) {
  // An explicit correction wins. A service's name alone is not hardware.
  if (m?.played_on===networks.psn) return 'psn';
  if (m?.played_on===networks.nintendo) return 'nintendo';
  if (m?.played_on) return playedOn(m.played_on).platform;
  if (['psn','xbox','nintendo'].includes(e.platform)) {
    // Use the same hardware rules as Legends, without guessing a generation
    // from today's date when an account reports several devices.
    const {keys,place} = copyConsoles(e.platform,m);
    if (place==='pc') return place;
    if (e.platform==='nintendo' && !m?.device) return 'nintendo';
    if (keys.length===1) return keys[0];
    const suffix = splitSystem(e.title || '').system;
    return suffix ? playedOn(suffix).platform : e.platform;
  }
  const device = m?.device || splitSystem(e.title || '').system;
  if (device) {
    const p = playedOn(device).platform;
    if (Object.hasOwn(PLAYED_ON,p)) return p;
  }
  return canonicalPlatform(e.platform);
}

// User-entered dates may be partial. Only a release identified for the
// actual copy is a hard limit. A store's remaster match is never one.
export function knownLaunch(e) {
  const m=JSON.parse(e.meta || '{}');
  if (originalPlay(m)) return Number.isInteger(m.release?.year) ? String(m.release.year) : null;
  const system=copyPlatform(e,m);
  if (system && m.memory?.platform===system) {
    return m.memory.release_on || (Number.isInteger(m.memory.release_year) ? String(m.memory.release_year) : null);
  }
  const game=shelfGame(system,e.title);
  return launchDay(system,e.title) || (game ? game.release_on || String(game.year) : null);
}

// Bound guesses for this Steam copy only. An explicitly distinguished
// release wins over a store listing shared with a later edition.
export function steamReleaseStart(entry) {
  const known = knownLaunch(entry);
  if (known) return localDay(known.length === 4 ? known + '-01-01' : known);
  if (originalPlay(JSON.parse(entry.meta || '{}'))) return null;
  const h = JSON.parse(entry.hist || '{}');
  const stamp = h?.early_at ?? h?.release_at; // (playable from early access on)
  if (!(Number.isFinite(stamp) && stamp > 0 && stamp <= 8640000000000000)) return null;
  // The store sends a calendar date. Date.parse may give UTC midnight.
  if (stamp % 86400000 === 0) return localDay(calendarDay(stamp));
  const d = new Date(stamp);
  return d.setHours(0,0,0,0);
}

// A file can supply a year or a month. The boundary in hist is for arithmetic.
// Older files used local noon on the first day for both partial and exact dates.
// When that is ambiguous, keep the less precise value.
export function filePeriod(h) {
  if (!h.first_played_at) return null;
  if (h.first_played_precision) return /^\d{4}(-\d{2})?$/.test(h.first_played_precision) ? h.first_played_precision : null;
  const d = new Date(h.first_played_at);
  if (d.getDate() !== 1 || d.getHours() !== 12 || d.getMinutes() || d.getSeconds() || d.getMilliseconds()) return null;
  return String(d.getFullYear()) + (d.getMonth() ? '-' + String(d.getMonth()+1).padStart(2,'0') : '');
}

// Dates for the game as a whole can only be bounded if every counted
// copy is known. A different or unidentified copy may be older.
export function earliestLaunch(entries) {
  const launches = entries.filter(e=>!e.excluded && (e.platform!=='manual' ||
    JSON.parse(e.meta || '{}')?.played_on || knownLaunch(e))).map(knownLaunch);
  return launches.length && launches.every(Boolean) ? launches.sort()[0] : null;
}

// Store normalization intentionally takes some of these names off. That is
// useful for search, but the newer edition's date is not the original's.
export function editionLabel(title) {
  return String(title || '').toLowerCase().replace(/['’]/g,'').replace(/\bgoty\b(?: edition)?/g,'game of the year edition')
    .match(/\b(?:directors cut|(?:ultimate|special|complete|definitive|game of the year|reloaded|anniversary) edition|remaster(?:ed)?|remake|hd collection|master collection)\b/)?.[0] || null;
}

// A regional reference is a useful default for a new estimate. It does
// not prove that an existing, explicitly dated play is wrong.
export function regionalAlternative(e, game, first, released) {
  if (!(game.release_date > 0 && first > 0 && first < released) || !String(e.ext_id || '').startsWith('playthrough:')) return null;
  const meta = JSON.parse(e.meta || '{}');
  if (meta.memory || originalPlay(meta)) return null;
  const day = launchDay(copyPlatform(e,meta),e.title);
  if (!day || released !== localDay(day)) return null;
  const earlier = calendarDay(game.release_date);
  return earlier.slice(0,4) === day.slice(0,4) && earlier < day && first >= localDay(earlier) ? earlier : null;
}

// A newer edition's release cannot date a play on an older system. Don't
// infer an exact original day from a year, a remaster, or the play itself.
export function copyRelease(e, game, h = JSON.parse(e.hist || '{}')) {
  const m = JSON.parse(e.meta || '{}');
  const title = e.title || game.title || '';
  const platform = copyPlatform(e,m);
  if (originalPlay(m)) return null;
  if (m.memory?.platform === platform) {
    if (m.memory.release_on) return localDay(m.memory.release_on);
    // The earliest IGDB date can refer to a different port or region.
    if (m.memory.release_year) return null;
  }
  if (h.release_at > 0) return h.release_at;
  const exact = launchDay(platform,title) || shelfGame(platform,title)?.release_on;
  if (exact) return localDay(exact);
  const date = game.release_date;
  if (!(date > 0 && Number.isFinite(date))) return null;
  const y = new Date(date).getUTCFullYear();
  // A provider named Xbox covers every generation. A bare PlayStation account
  // similarly doesn't identify a PS1.
  const span = platform === 'xbox' || platform === 'psn' ? null : hardwareYears(m.device || m.played_on || platform);
  if (span?.[1] && y > span[1]) return null;
  const name = game.igdb_name || game.name || '';
  if (name && editionLabel(name) !== editionLabel(title)) return null;
  // An exact console on the copy outranks a listing for another console.
  // Unknown hardware or missing tags are not evidence of a disagreement.
  if (game.release_platforms && !['xbox','psn','nintendo'].includes(platform)) {
    const keys = gameConsoles(JSON.parse(game.release_platforms)).keys;
    if (keys.length && copyConsoles(platform,{}).keys.length === 1 && !keys.includes(platform)) return null;
  }
  const version = /\b(remaster(?:ed)?|remake|re[- ]?release|definitive edition|hd collection|master collection)\b/i;
  if (version.test(name) && !version.test(title)) return null;
  if ((version.test(name) || version.test(title)) && e.account_id == null &&
      (e.first_played_at || h.first_played_at) && new Date(e.first_played_at || h.first_played_at).getFullYear() < y) return null;
  const explicitly = /\(((?:19|20)\d\d)\)$/.exec(splitSystem(title).name);
  if (explicitly && Number(explicitly[1]) + 1 < y) return null;
  const known = catalog().byKey.get(identity(title)) || [];
  // The same title is sometimes used for the original and a reboot. An
  // older copy last played before the reboot cannot be dated by the reboot.
  const last = e.last_played_at || h.last_played_at;
  if (last > 0 && last < date && known.some(({e:g}) => g.year && g.year + 1 < y && g.year <= new Date(last).getUTCFullYear())
      && known.some(({e:g}) => g.year === y)) return null;
  if (known.some(({e:g}) => VERSION_KINDS.has(g.kind) && g.year && g.year + 1 < y)) return null;
  if (known.some(({e:g}) => g.year && g.year + 1 < y) && !known.some(({e:g}) => Math.abs(g.year - y) <= 1)) return null;
  return date;
}
