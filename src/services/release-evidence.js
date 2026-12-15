// A title can have one IGDB match but several generations of play. This module
// deals in calendar days (not instants) until the user's local chart is built.
import { playedOn } from './playedon.js';
import { normalizeTitle } from './titles.js';
import { BY_KEY, yearless, VERSION_KINDS } from './franchises/catalog.js';
import { hardwareYears, splitSystem } from './franchises/parts.js';

// Verified North American releases. See docs/REMEMBER.md for date sources.
const days = [
  ['gamecube','Super Smash Bros. Melee','2001-12-03'],
  ['n64','GoldenEye 007','1997-08-25'],
  ['n64','Super Mario 64','1996-09-26'],
  ['ps2','God of War','2005-03-22'],
  ['ps4','God of War','2018-04-20'],
];
const identity = title => normalizeTitle(yearless(splitSystem(title || '').name));
const dates = new Map(days.map(([system,title,date]) => [system+':'+identity(title),date]));
export const launchDay = (system,title) => dates.get(system+':'+identity(title)) || null;
export const calendarDay = ms => new Date(ms).toISOString().slice(0,10);
export const localDay = day => {
  const [y,m,d] = day.split('-').map(Number);
  return new Date(y,m-1,d).getTime();
};
export const originalPlay = m => m?.release === 'original' || typeof m?.release?.title === 'string';
export function copyPlatform(e, m = JSON.parse(e.meta || '{}')) {
  return playedOn(m.played_on || m.device || splitSystem(e.title || '').system || e.platform).platform;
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
  const exact = launchDay(platform,title);
  if (exact) return localDay(exact);
  const date = game.release_date;
  if (!(date > 0 && Number.isFinite(date))) return null;
  const y = new Date(date).getUTCFullYear();
  // A provider named Xbox covers every generation. A bare PlayStation account
  // similarly doesn't identify a PS1.
  const span = platform === 'xbox' || platform === 'psn' ? null : hardwareYears(m.device || m.played_on || platform);
  if (span?.[1] && y > span[1]) return null;
  const name = game.igdb_name || game.name || '';
  const version = /\b(remaster(?:ed)?|remake|re[- ]?release|definitive edition|hd collection|master collection)\b/i;
  if (version.test(name) && !version.test(title)) return null;
  if ((version.test(name) || version.test(title)) && e.account_id == null &&
      e.first_played_at && new Date(e.first_played_at).getFullYear() < y) return null;
  const explicitly = /\(((?:19|20)\d\d)\)$/.exec(splitSystem(title).name);
  if (explicitly && Number(explicitly[1]) + 1 < y) return null;
  const catalog = BY_KEY.get(identity(title)) || [];
  if (catalog.some(({e:g}) => VERSION_KINDS.has(g.kind) && g.year && g.year + 1 < y)) return null;
  if (catalog.some(({e:g}) => g.year && g.year + 1 < y) && !catalog.some(({e:g}) => Math.abs(g.year - y) <= 1)) return null;
  return date;
}
