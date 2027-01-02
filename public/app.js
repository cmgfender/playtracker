import './device.js'; // first: it decides how dates and numbers are written
import './older.js'; // before anything that needs what an older browser lacks
import './offline-edits.js';
import { ipad, markFold, foldSidebar } from './ipad.js';
import { family, allowSoloOffline, discardSoloCache, gatewayLink, householdNeedsLiveStatus, householdStatus, takeHouseholdLink, startHousehold, profile, leaveHousehold, signOut } from './household.js';
import { searchDestinations } from './find.js';
import { sections as librarianSections, sectionNav } from './pages/librarian-home.js';
import { pages, addPlaySheet, layoutModal, SETTINGS_INDEX, paintTimer, refreshTimer, startTimerSheet } from './pages.js';
import { suggestModal } from './suggest.js';
import { BRAND } from './brand.js';
import { DEVICE, LOCALE } from './device.js';
import { barState, nativeBars } from './nativebars.js';
import { nativeSymbols } from './symbols.js';
import { dragSheet, plainTyping, returnKeys, scrollHidesKeyboard, sheetFollow, swipeRows, twoHeights, slideStars, holdRows, dragGames } from './touch.js';
import { SCOPES, forgetSearches, keepSearch, nativeSearch, recentSearches } from './appsearch.js';
import { shows } from './show.js';

/** Where people write to the developer: help with the app, and everything else. Only these addresses, never a person's name. */
export const CONTACT = { help: 'help@charleschuckcharlie.com', info: 'info@charleschuckcharlie.com' };

// ---------- tiny helpers ----------

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
/** Words as a search box compares them: no capitals, accents, spaces or marks, so "assassins" finds Assassin’s Creed. */
export const searchText = (v) => String(v ?? '').normalize('NFKD').toLowerCase().replace(/[\p{M}\s\p{P}]/gu, '');

export function fmtMin(m, { short = false, precise = false } = {}) {
  m = Math.round(Number(m) || 0);
  if (m < 60) return `${m}m`;
  if (state.settings?.time_format === 'decimal') {
    const h = m / 60;
    return short || (!precise && h >= 100) ? `${Math.round(h).toLocaleString()}h` : `${Number(h.toFixed(1)).toLocaleString()}h`;
  }
  const h = Math.floor(m / 60);
  const r = m % 60;
  // in whole hours: the nearest one (44h 56m is "45h", not "44h")
  if (short || (!precise && h >= 100)) return `${Math.round(m / 60).toLocaleString()}h`;
  const hours = precise ? h.toLocaleString() : h;
  return r ? `${hours}h ${r}m` : `${hours}h`;
}

/** "1 session", "3 sessions" (or a custom plural: plural(n, 'entry', 'entries')). */
export const plural = (n, word, many = `${word}s`) => `${typeof n === 'number' ? n.toLocaleString() : n} ${n === 1 ? word : many}`;

export function fmtHours(m, digits = 1) {
  const h = (Number(m) || 0) / 60;
  return h >= 100 ? Math.round(h).toLocaleString() : h.toFixed(h >= 10 ? 0 : digits).replace(/\.0$/, '');
}

// A time drawn as a big figure: the numbers lead and their h and m sit back. It still reads "1h 30m".
export const bigTime = (text) => String(text).replace(/(\d)([hm])\b/g, '$1<small class="u">$2</small>');

// A long time in whole units, the same wherever it is said: months up to two years, then years.
// (Rounding made 22 months "2 years" in one place and "a year" in another.)
const longAge = (days) => (days < 730 ? [Math.max(1, Math.floor(days / 30.44)), 'month'] : [Math.floor(days / 365.25), 'year']);
/** "22 months", "3 years" */
export const longSpan = (days) => plural(...longAge(days));

const rtf = new Intl.RelativeTimeFormat(LOCALE, { numeric: 'auto' });
export function ago(t) {
  if (!t) return 'never';
  const diff = t - Date.now();
  const abs = Math.abs(diff);
  if (abs >= 2592e6) {
    const [n, u] = longAge(abs / 864e5);
    return rtf.format(Math.sign(diff) * n, u);
  }
  const units = [['week', 6048e5], ['day', 864e5], ['hour', 36e5], ['minute', 6e4]];
  for (const [u, ms] of units) if (abs >= ms) return rtf.format(Math.round(diff / ms), u);
  return diff > 0 ? 'in a moment' : 'just now';
}

const formatters = new Map();
let zone;
/**
 * A date or time in words, as toLocaleDateString(undefined, opts) says it. That builds a formatter for
 * every call and a long list makes hundreds, so one is kept for each set of options, until the device
 * moves to another time zone.
 */
export function dateText(t, opts) {
  const now = new Date().getTimezoneOffset();
  if (now !== zone) { formatters.clear(); zone = now; }
  const key = JSON.stringify(opts);
  if (!formatters.has(key)) formatters.set(key, new Intl.DateTimeFormat(LOCALE, opts));
  const d = new Date(t);
  return Number.isNaN(d.getTime()) ? String(d) : formatters.get(key).format(d);
}

export function fmtDate(t, opts = { month: 'short', day: 'numeric' }) {
  if (!t) return '—';
  const d = new Date(t);
  const now = new Date();
  // the last weeks need no year either: in January, "Dec 28" is the one just gone
  const near = d.getFullYear() === now.getFullYear() || (d < now && now - d < 60 * 864e5);
  return dateText(d, near ? opts : { ...opts, year: 'numeric' });
}

export function fmtTime(t) {
  return t ? dateText(t, { hour: 'numeric', minute: '2-digit' }) : '';
}

export function dayLabel(t) {
  const d = new Date(t); d.setHours(0, 0, 0, 0);
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const diff = Math.round((today - d) / 864e5);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  if (diff < 7 && diff > 0) return dateText(d, { weekday: 'long' });
  return fmtDate(t, { weekday: 'short', month: 'short', day: 'numeric' });
}

// colours are theme tokens (app.css): the light theme darkens them to stay readable on white
export const PLATFORMS = {
  steam: { label: 'Steam', color: 'var(--steam)', short: 'S' },
  xbox: { label: 'Xbox', color: 'var(--xbox)', short: 'X' },
  psn: { label: 'PlayStation', color: 'var(--psn)', short: 'P' },
  nintendo: { label: 'Nintendo Switch', color: 'var(--nintendo)', short: 'N' },
  // (\u200b: a narrow card breaks the name between its two words)
  retroachievements: { label: 'Retro\u200bAchievements', color: 'var(--retroachievements)', short: 'R' },
  romm: { label: 'RomM', color: 'var(--romm)', short: 'M' },
  gamevault: { label: 'GameVault', color: 'var(--gamevault)', short: 'G' },
  lichess: { label: 'Lichess', color: 'var(--lichess)', short: 'L' },
  guildwars2: { label: 'Guild Wars 2', color: 'var(--guildwars2)', short: 'G' },
  questarr: { label: 'Questarr', color: 'var(--questarr)', short: 'Q' },
  chesscom: { label: 'Chess.com', color: 'var(--chesscom)', short: 'C' },
  activitywatch: { label: 'ActivityWatch', color: 'var(--activitywatch)', short: 'A' },
  gamescrobbler: { label: 'GameScrobbler', color: 'var(--gamescrobbler)', short: 'GS' },
  tetrio: { label: 'TETR.IO', color: 'var(--tetrio)', short: 'T' },
  drop: { label: 'Drop', color: 'var(--drop)', short: 'D' },
  gaseous: { label: 'Gaseous', color: 'var(--gaseous)', short: 'Ga' },
  onlinego: { label: 'Online-Go', color: 'var(--onlinego)', short: 'G' },
  homeassistant: { label: 'Home Assistant', color: 'var(--homeassistant)', short: 'H' },
  rescuetime: { label: 'RescueTime', color: 'var(--rescuetime)', short: 'R' },
  zaparoo: { label: 'Zaparoo', color: 'var(--zaparoo)', short: 'Z' },
  muos: { label: 'muOS', color: 'var(--muos)', short: 'mu' },
  lishogi: { label: 'Lishogi', color: 'var(--lishogi)', short: 'Li' },
  tachi: { label: 'Tachi', color: 'var(--tachi)', short: 'Ta' },
  // (the numbers Destiny 2 keeps: no game and no hour is this account's)
  bungie: { label: 'Bungie', color: 'var(--bungie)', short: 'B' },
  itch: { label: 'itch.io', color: 'var(--itch)', short: 'It' },
  pcgames: { label: 'PC games', color: 'var(--pcgames)', short: 'PC' },
  // Switch games an import brought (a spreadsheet, GameTrack): no account syncs them
  switch: { label: 'Switch (imported)', color: 'var(--nintendo)', short: 'N' },
  custom: { label: 'Custom', color: 'var(--custom)', short: 'C' },
  manual: { label: 'Manual', color: 'var(--manual)', short: 'M' },
  import: { label: 'Imported', color: 'var(--import)', short: 'I' },
};
// a console a playthrough names, by its key (src/services/playedon.js PLAYED_ON keeps the same names)
export const CONSOLE_NAMES = {
  atari2600: 'Atari 2600', nes: 'NES', snes: 'SNES', n64: 'Nintendo 64', gamecube: 'GameCube', wii: 'Wii', wiiu: 'Wii U', switch2: 'Switch 2',
  gb: 'Game Boy', gbc: 'Game Boy Color', gba: 'Game Boy Advance', nds: 'Nintendo DS', '3ds': 'Nintendo 3DS',
  sms: 'Master System', genesis: 'Genesis / Mega Drive', saturn: 'Saturn', dreamcast: 'Dreamcast',
  ps1: 'PlayStation (PS1)', ps2: 'PlayStation 2', ps3: 'PlayStation 3', ps4: 'PlayStation 4', ps5: 'PlayStation 5', psp: 'PSP', vita: 'PS Vita',
  xbox_og: 'Xbox (original)', x360: 'Xbox 360', xone: 'Xbox One', xsx: 'Xbox Series X|S', pc: 'PC', mac: 'Mac', mobile: 'Phone or tablet', arcade: 'Arcade', other: 'Somewhere else',
  odyssey: 'Magnavox Odyssey', channelf: 'Fairchild Channel F', astrocade: 'Bally Astrocade', odyssey2: 'Magnavox Odyssey 2', intellivision: 'Intellivision',
  gamewatch: 'Game & Watch', arcadia2001: 'Arcadia 2001', colecovision: 'ColecoVision', vectrex: 'Vectrex', atari5200: 'Atari 5200', sg1000: 'SG-1000',
  atari7800: 'Atari 7800', tg16: 'TurboGrafx-16', lynx: 'Atari Lynx', neogeo: 'Neo Geo', gamegear: 'Game Gear', cdi: 'Philips CD-i', segacd: 'Sega CD',
  supervision: 'Watara Supervision', pico: 'Sega Pico', cd32: 'Amiga CD32', '3do': '3DO', jaguar: 'Atari Jaguar', sega32x: 'Sega 32X', pcfx: 'PC-FX',
  virtualboy: 'Virtual Boy', pippin: 'Apple Pippin', gamecom: 'Game.com', ngp: 'Neo Geo Pocket', wonderswan: 'WonderSwan', nuon: 'Nuon', pokemonmini: 'Pokémon mini',
  ngage: 'N-Gage', gizmondo: 'Gizmondo', zeebo: 'Zeebo', ouya: 'Ouya', stadia: 'Google Stadia', evercade: 'Evercade', playdate: 'Playdate', appleii: 'Apple II',
  trs80: 'TRS-80', atari8bit: 'Atari 8-bit', vic20: 'VIC-20', ti99: 'TI-99/4A', bbcmicro: 'BBC Micro', pc88: 'PC-88', zxspectrum: 'ZX Spectrum', c64: 'Commodore 64',
  pc98: 'PC-98', msx: 'MSX', amstradcpc: 'Amstrad CPC', atarist: 'Atari ST', amiga: 'Amiga', x68000: 'Sharp X68000', fmtowns: 'FM Towns', quest: 'Meta Quest',
};
// their hues (close to the machine's own colours), and the letters on their badges; any other gets a hue from its name
const CONSOLE_HUE = {
  nes: 4, snes: 262, n64: 48, gamecube: 268, wii: 172, wiiu: 186, switch2: 356, gb: 75, gbc: 285, gba: 236, nds: 210, '3ds': 350, sms: 12, genesis: 214, saturn: 226,
  dreamcast: 22, ps1: 218, ps2: 230, ps3: 206, ps4: 214, ps5: 222, psp: 196, vita: 204, xbox_og: 104, x360: 92, xone: 120, xsx: 132, atari2600: 28, atari5200: 36,
  atari7800: 44, lynx: 50, jaguar: 0, gamegear: 172, segacd: 222, sega32x: 48, tg16: 18, neogeo: 46, virtualboy: 356, colecovision: 200, intellivision: 32, c64: 242,
  amiga: 8, zxspectrum: 300,
};
const BADGE = {
  nes: 'NES', snes: 'SNES', n64: 'N64', gamecube: 'GC', wii: 'Wii', wiiu: 'WiiU', switch2: 'SW2', gb: 'GB', gbc: 'GBC', gba: 'GBA', nds: 'DS', '3ds': '3DS', sms: 'SMS',
  genesis: 'GEN', saturn: 'SAT', dreamcast: 'DC', ps1: 'PS1', ps2: 'PS2', ps3: 'PS3', ps4: 'PS4', ps5: 'PS5', psp: 'PSP', vita: 'VITA', xbox_og: 'XB', x360: '360',
  xone: 'ONE', xsx: 'X|S', atari2600: '2600', atari5200: '5200', atari7800: '7800', gamegear: 'GG', segacd: 'SCD', sega32x: '32X', tg16: 'TG16', neogeo: 'NG', ngp: 'NGP',
  '3do': '3DO', virtualboy: 'VB', c64: 'C64', msx: 'MSX', cd32: 'CD32', cdi: 'CD-i', arcade: 'ARC', pc: 'PC', mac: 'Mac',
};
// stores and front ends an import names (src/services/launchers.js)
const STORES = { epic: 'Epic Games', ubisoft: 'Ubisoft', battlenet: 'Battle.net', amazon: 'Amazon Games', retroarch: 'RetroArch' };
// a platform an import named: initials keep their capitals ("PC", "GOG", "N64"), other names get one
const INITIALS = /^(?:pc|dos|gog|ea|vr|nes|snes|n64|gba|gbc|nds|3ds|psp|ps[1-5]|psvr2?|ios)$/;
export function plat(p) {
  if (Object.hasOwn(PLATFORMS, p)) return PLATFORMS[p];
  let h = 0; for (const c of String(p)) h = (h * 31 + c.charCodeAt(0)) % 360;
  if (Object.hasOwn(CONSOLE_HUE, p)) h = CONSOLE_HUE[p];
  const own = (names) => (Object.hasOwn(names, p) ? names[p] : '');
  const label = own(CONSOLE_NAMES) || own(STORES) || (INITIALS.test(p) ? String(p).toUpperCase() : String(p).replace(/-/g, ' ').replace(/(^| )\w/g, (c) => c.toUpperCase()));
  return { label, color: `hsl(${h} 70% var(--console-l, 60%))`, short: own(BADGE) || label[0]?.toUpperCase() || '?' };
}
export const platDot = (p) => `<span class="dot" style="background:${plat(p).color}" title="${esc(plat(p).label)}"></span>`;
export const platformNames = (g) => g.manual_system || g.platforms.filter((p) => p !== 'manual' || g.platforms.length === 1).map((p) => plat(p).label).join(' · ');
// Shared plain text for read-only search and write destinations.
export function releaseHint(g) {
  const years=g.edition?.years || [];
  if (!years.length) return '';
  return years.join(' / ') + (g.edition.catalog ? ' (IGDB)' : ' release');
}
export function gameIdentity(g) {
  const system=platformNames(g);
  // (an account named after its platform says nothing the platform doesn't)
  const named=system.toLowerCase().split(' · ');
  const accounts=(g.edition?.accounts || []).filter(a=>!named.includes(a.toLowerCase()));
  const time=g.minutes ? fmtMin(g.minutes,{precise:true}) : g.excluded_minutes ? 'Excluded from totals'
    : hasPlayed(g) ? 'Played · Hours unknown' : '0m recorded';
  return [system,releaseHint(g),accounts.join(', '),time,g.hidden && 'Hidden',
    g.status !== 'unset' && STATUSES[g.status]?.label].filter(Boolean).join(' · ');
}
export const platTag = (p) => `<span class="plat">${platDot(p)}${esc(plat(p).label)}</span>`;
/** Account chip: the platform's letter (or a console's initials) on a tint of its colour, never white text on a solid fill. */
export const platIcon = (p, size = 34) => `<span class="plat-ic" style="--pc:${plat(p).color};width:${size}px;height:${size}px;font-size:${Math.round(size * [0.4, 0.4, 0.38, 0.32, 0.26][Math.min(plat(p).short.length, 4)])}px" title="${esc(plat(p).label)}" aria-hidden="true">${esc(plat(p).short)}</span>`;

export const STATUSES = {
  unset: { label: 'No status', cls: '' },
  playing: { label: 'Playing', cls: 'accent' },
  backlog: { label: 'Backlog', cls: '' },
  paused: { label: 'Paused', cls: 'warn' },
  beaten: { label: 'Beaten', cls: 'good' },
  completed: { label: 'Completed', long: 'Completed (100%)', cls: 'good' },
  dropped: { label: 'Dropped', cls: 'bad' },
  wishlist: { label: 'Wishlist', cls: '' },
};

/** A library tag filter item, kind:name, with | and \\ in the name escaped (as GET /games reads tag=). */
export const tagItem = (kind, name) => `${kind}:${String(name).replace(/[\\|]/g, (c) => `\\${c}`)}`;
/** The items of a tag= value (see tagItem). */
export function splitTags(v) {
  const out = []; let cur = '';
  const s = String(v || '');
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '\\' && i + 1 < s.length) cur += s[++i];
    else if (s[i] === '|') { out.push(cur); cur = ''; } else cur += s[i];
  }
  out.push(cur);
  return out.map((x) => x.trim()).filter(Boolean);
}
/** A link to the library filtered by one tag. */
export const tagHref = (kind, name) => `/library?tag=${encodeURIComponent(tagItem(kind, name))}`;

/** A title's placeholder hue (0-359): the same game always gets the same colours. */
export function coverHue(s) { let h = 0; for (const c of String(s)) h = (h * 33 + c.charCodeAt(0)) % 360; return h; }

const SMALL_WORDS = new Set(['of', 'the', 'a', 'an']);
/** Two initials from the significant words: "God of War" -> "GW", "Baldur's Gate 3" -> "BG". */
export function monogram(title) {
  const words = String(title || '').replace(/[^\p{L}\p{N}\s]/gu, '').split(/\s+/).filter(Boolean);
  const sig = words.filter((w) => !SMALL_WORDS.has(w.toLowerCase()));
  return (sig.length ? sig : words).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
}

// a URL safe inside CSS url('...'): quotes, parentheses, backslashes and newlines percent-encoded
export const cssUrl = (u) => String(u).replace(/['"()\\\s]/g, (c) => `%${c.charCodeAt(0).toString(16).padStart(2, '0')}`);
/**
 * An image address at about the width it is drawn at, where its host can scale it. Xbox sends its art
 * as it was uploaded - a cover of 1.5 MB, an achievement icon of 3 MB - and a library of 600 such
 * covers is most of a gigabyte; asked for 360px, the same cover is 40 KB. Hosts that cannot scale
 * (Steam, IGDB: already small) are left as they are.
 */
export function sized(url, w = 360) {
  const u = String(url || '');
  if (!u || /[?&]w=\d/.test(u)) return u;
  if (/^https?:\/\/store-images\.s-microsoft\.com\/image\//.test(u)) return `${u}${u.includes('?') ? '&' : '?'}w=${w}`;
  if (/^https?:\/\/images-eds(?:-ssl)?\.xboxlive\.com\/image\?/.test(u)) return `${u}&w=${w}`;
  if (/^https:\/\/(?:image\.api\.playstation\.com|psnobj\.prod\.dl\.playstation\.net)\//.test(u) && !u.includes('?')) return `${u}?w=${w}`;
  if (w <= 256 && /^https:\/\/atum-img-lp1\.cdn\.nintendo\.net\/.+_512$/.test(u)) return u.replace(/_512$/, '_256');
  return u;
}
/** `src` (and where it was scaled, the address as it was: the image falls back to it if the scaled one fails). */
export const imgSrc = (url, w = 360) => { const s = sized(url, w); return `src="${esc(s)}"${s !== url ? ` data-full="${esc(url)}"` : ''}`; };
// a scaled image its host refuses: once more as it was, before whatever the image does when it fails
// What an image does when it loads or fails, named in data attributes rather than inline onload /
// onerror handlers, so the page can run under a Content-Security-Policy that refuses inline script:
// data-fade (add .ok once loaded), data-fail = remove | hide | vg (vgImgFail) | ini (its monogram).
const IMG_FAIL = {
  remove: (img) => img.remove(),
  hide: (img) => { img.style.visibility = 'hidden'; },
  vg: (img) => window.vgImgFail(img),
  ini: (img) => img.replaceWith(Object.assign(document.createElement('span'), { className: 'tc-ini', textContent: img.dataset.ini })),
};
document.addEventListener('error', (e) => {
  const t = e.target;
  if (t?.tagName !== 'IMG') return;
  // a scaled image its host refuses: once more as it was, before whatever the image does when it fails
  if (t.dataset.full) {
    const full = t.dataset.full;
    delete t.dataset.full;
    t.src = full;
    return;
  }
  state.missed = true; // (a cover lost on the way is asked for again when the network is back)
  IMG_FAIL[t.dataset.fail]?.(t);
}, true);
document.addEventListener('load', (e) => {
  if (e.target?.tagName !== 'IMG' || !('fade' in e.target.dataset)) return;
  e.target.classList.add('ok');
  drawn.add(e.target.getAttribute('src'));
}, true);
// buttons and links that used inline onclick: data-reload, data-back (history back when there is one)
document.addEventListener('click', (e) => {
  const el = e.target.closest?.('[data-reload],[data-back]');
  if (!el) return;
  if ('reload' in el.dataset) { location.reload(); return; }
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button) return;
  // A deep link can have history on a completely different site.
  e.preventDefault(); e.stopPropagation();
  if (history.state?.n > 0) history.back();
  else navigate(el.getAttribute('href') || '/library', { replace: true });
}, true);

/** Covers this page has drawn: the browser still holds them, so a page drawn again shows them at once, with no fade from their placeholders. */
const drawn = new Set();
/** Cover art, or a tinted placeholder (colours from app.css, per theme) with the title and a monogram. */
export function cover(g, cls = '', style = '') {
  const title = g.title || '';
  const full = title.length > 28 ? title.split(/\s+/).slice(0, 4).join(' ') : title;
  const how = drawn.has(sized(g.cover_url)) ? 'class="ok" decoding="sync"' : 'loading="lazy" decoding="async"';
  const img = g.cover_url ? `<img ${how} ${imgSrc(g.cover_url)} alt="" data-fade data-fail="remove">` : '';
  return `<div class="cover ${cls}" style="--ph-h:${coverHue(title)};${style}"><div class="ph"><span class="full">${esc(full)}</span><span class="ini">${esc(monogram(title))}</span></div>${img}</div>`;
}

/**
 * A cover that would not load, swapped for its tinted monogram instead of a blank box: in a
 * .fr-covers strip the strip closes up, and once none is left it becomes the placeholder
 * (data-mono, data-h on the strip); a lone image takes data-mono, data-h and data-ph (its
 * placeholder's class) from itself. Called from data-fail="vg".
 */
window.vgImgFail = (img) => {
  const box = img.closest('.fr-covers');
  if (box) {
    img.remove();
    const n = box.querySelectorAll('img').length;
    if (n) { box.classList.remove('n2', 'n3', 'n4'); if (n > 1) box.classList.add(`n${n}`); return; }
    box.className = 'fr-covers ph';
    box.style.setProperty('--ph-h', box.dataset.h || 0);
    box.innerHTML = `<span>${esc(box.dataset.mono || '')}</span>`;
    return;
  }
  const span = document.createElement('span');
  span.className = img.dataset.ph || 'ph';
  span.style.setProperty('--ph-h', img.dataset.h || 0);
  span.textContent = img.dataset.mono || '';
  span.setAttribute('aria-hidden', 'true');
  img.replaceWith(span);
};

// ---------- icons (inline, stroke-based) ----------
const P = {
  home: '<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/>',
  library: '<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/>',
  // a stopwatch; `history` (Improve history) is a clock running backwards and `clock` a plain one
  sessions: '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 1.5M10 2h4M12 2v3"/>',
  history: '<path d="M3 12a9 9 0 1 0 2.6-6.4L3 8"/><path d="M3 3v5h5M12 7v5l3 2"/>',
  stats: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  more: '<circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/>',
  captures: '<rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="9" r="2"/><path d="m4 18 5-5 3 3 4-5 5 6"/>',
  accounts: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  system: '<path d="M22 12h-4l-3 9L9 3l-3 9H2"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 0 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 0 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 0 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 0 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  dupes: '<rect x="8" y="8" width="13" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/>',
  sync: '<path d="M21 12a9 9 0 0 1-15.5 6.2L3 16M3 12a9 9 0 0 1 15.5-6.2L21 8M21 3v5h-5M3 21v-5h5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  star: '<path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z" fill="currentColor"/>',
  heart: '<path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8z"/>',
  heartFill: '<path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8z" fill="currentColor"/>',
  arrowR: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  up: '<path d="M12 19V5M5 12l7-7 7 7"/>',
  down: '<path d="M12 5v14M19 12l-7 7-7-7"/>',
  eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  eyeoff: '<path d="M17.9 17.9A10.4 10.4 0 0 1 12 19c-6.4 0-10-7-10-7a18.4 18.4 0 0 1 5.1-5.9M9.9 4.2A9.7 9.7 0 0 1 12 4c6.4 0 10 7 10 7a18.5 18.5 0 0 1-2.2 3.2M1 1l22 22"/>',
  edit: '<path d="M12 20h9M16.5 3.5a2.1 2.1 0 1 1 3 3L7 19l-4 1 1-4z"/>',
  trash: '<path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>',
  merge: '<path d="M6 3v6a6 6 0 0 0 6 6h6M18 21v-6M6 21v-6"/><circle cx="18" cy="15" r="0"/><path d="m15 12 3 3-3 3"/>',
  split: '<path d="M16 3h5v5M8 3H3v5M21 3l-7.5 7.5M3 3l7.5 7.5M12 22v-8"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12"/>',
  share: '<path d="M8 10H6a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7a2 2 0 0 0-2-2h-2M16 6l-4-4-4 4M12 2v13"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/>',
  key: '<circle cx="7.5" cy="15.5" r="5.5"/><path d="m21 2-9.6 9.6M15.5 7.5l3 3L22 7l-3-3"/>',
  code: '<path d="m16 18 6-6-6-6M8 6l-6 6 6 6"/>',
  // the brand mark's dashed V as a regular stroke-2 icon (the mark itself is too heavy beside other icons)
  trail: BRAND.glyph,
  external: '<path d="M7 17 17 7M8 7h9v9"/>',
  flame: '<path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.4-.5-2-1-3-1.1-2.1-.2-4 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.2.4-2.3 1-3.3.3 1.6 1.4 2.8 2.5 2.8z"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/>',
  redo: '<path d="m15 14 5-5-5-5"/><path d="M20 9H9a5 5 0 0 0 0 10h3"/>',
  back: '<path d="m15 18-6-6 6-6"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  bolt: '<path d="M13 2 3 14h9l-1 8 10-12h-9z"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 16v-4M12 8h.01"/>',
  chevR: '<path d="m9 18 6-6-6-6"/>',
  offline: '<path d="M2 2l20 20M8.5 16.4a5 5 0 0 1 7 0M5 12.9a10 10 0 0 1 4.2-2.4M19 12.9a10 10 0 0 0-2.3-1.6M1.4 9a15 15 0 0 1 4.5-2.9M22.6 9A15 15 0 0 0 10.7 5.1M12 20h.01"/>',
  // Insights: a trend over an axis (Stats is plain bars)
  insights: '<path d="M3 3v18h18"/><path d="m7 15 4-4 3 3 5-6"/>',
  wrench: '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94z"/>',
  book: '<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5z"/><path d="M4 20.5A2.5 2.5 0 0 0 6.5 23H20v-5"/><path d="M9 8h6"/>',
  user: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="10" r="3"/><path d="M6.2 18.4a7 7 0 0 1 11.6 0"/>',
  trophy: '<path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M17 5h3a3 3 0 0 1-3 4M7 5H4a3 3 0 0 0 3 4"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  sidebar: '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9 4v16"/>',
  keyboard: '<rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/>',
  filter: '<path d="M3 5h18l-7 8.5V19l-4 2v-7.5z"/>',
  chevD: '<path d="m6 9 6 6 6-6"/>',
  theme: '<circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 0 0 18z" fill="currentColor"/>',
  // What should I play?: a compass (the card), play, pick again, not now, never
  compass: '<circle cx="12" cy="12" r="9"/><path d="m15.5 8.5-2 5-5 2 2-5z"/>',
  play: '<path d="M7 4.5v15l12-7.5z"/>',
  pause: '<path d="M8 5v14M16 5v14"/>',
  shuffle: '<path d="M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5"/>',
  moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>',
  bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
  // Customize: sliders (the gear is Settings)
  sliders: '<path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1"/><circle cx="15" cy="6" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="17" cy="18" r="2"/>',
  ban: '<circle cx="12" cy="12" r="9"/><path d="m5.7 5.7 12.6 12.6"/>',
};
export function icon(name, cls = '') {
  return `<svg class="${cls}" data-ic="${name}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[name] || ''}</svg>`;
}

// ---------- brand ----------
// (name, words, mark and colours: brand.js)
export const APP = BRAND.name;
// the logo tile's contents: the brand's full icon when it has one, else the mark on the gradient
export const MARK = BRAND.icon ? `<img src="${BRAND.icon}" alt="">` : BRAND.mark;

/** Tile + wordmark. `sub` adds the sub-line ("Game tracker", sidebar); `stacked` is the centred login / first-run lockup. */
export function brand({ sub = false, stacked = false, link = true, cls = '' } = {}) {
  const inner = `<span class="brand-mark">${MARK}</span><span class="brand-word">${APP}${sub ? ` <small>${BRAND.sub}</small>` : ''}</span>`;
  const c = `brand${stacked ? ' brand-stack' : ''}${cls ? ` ${cls}` : ''}`;
  // (its name starts with the words it shows, "Vestigo Game tracker": what you see is what you say to voice control)
  return link ? `<a class="${c}" href="/" data-link aria-label="${APP}${sub ? ` ${BRAND.sub}` : ''}, home">${inner}</a>` : `<div class="${c}">${inner}</div>`;
}
export const tagline = () => `<p class="tagline">${BRAND.tagline}</p>`;

/** Tab / history title: "Vestigo" alone, or "<page> · Vestigo". */
export function setTitle(page = '') {
  // A pending game lookup may complete after the household screen is hidden.
  if (family && (document.hidden || document.body.classList.contains('hh-covered'))) return;
  document.title = page ? `${page} · ${APP}` : APP;
}

// ---------- API client ----------
// A connected device can still be talking to an older server.
export const hasPlayed = (g) => g.is_played ?? g.played ?? !!(g.minutes || g.last_played_at || ['playing', 'beaten', 'completed', 'dropped'].includes(g.status));

/**
 * What these show is from before a new search or filter, until its answer is drawn. With a slow server they fade
 * after a moment (app.css, .outdated), so nobody reads the old results as the new ones.
 */
export function outdated(on, ...parts) {
  for (const el of parts) {
    if (!el) continue;
    el.classList.toggle('outdated', on && !el.querySelector('.skel')); // (a loading shape isn't old)
    if (on) el.setAttribute('aria-busy', 'true'); else el.removeAttribute('aria-busy');
  }
}

// Long-lived native sheets must not carry an old game ID across sign-out.
export function sessionGuard() {
  const generation = sessionGeneration;
  return () => generation === sessionGeneration;
}

// ---------- a tap the server hasn't answered yet ----------
// Most choices in a sheet or menu change nothing on screen until their save is confirmed, and some sheets open
// only once their contents are here. With a server far away that looked like a missed tap, so the button itself
// says it is waiting.
const TAP_WAIT = 300;
let tap = null;
window.addEventListener('click', (e) => {
  const el = e.target.closest?.('button, [role="button"], [role="menuitem"]');
  tap = el ? { el, at: performance.now(), was: el.outerHTML, open: 0 } : null;
}, true);
/**
 * Marks the button whose tap sent this request, once that has taken a moment. Returns what to call when it's over.
 * A tap can save two things in a row (`save`): the second follows right after the first.
 */
function tapWaits(save) {
  const t = tap;
  if (!t || performance.now() - ((save && t.saved) || t.at) > 100) return () => {};
  const { el } = t;
  t.open++;
  t.timer ??= setTimeout(() => {
    // gone, disabled, already different or under a sheet that opened: it has shown that it heard you
    const over = [...document.querySelectorAll('.overlay:not(.closing) .modal, .fmenu')].at(-1);
    if (!t.open || !el.isConnected || el.disabled || el.outerHTML !== t.was || (over && !over.contains(el))) return;
    el.style.setProperty('--waits', getComputedStyle(el).color);
    el.dataset.waits = el.offsetWidth > 200 ? 'row' : 'button';
    el.setAttribute('aria-busy', 'true');
  }, TAP_WAIT);
  return () => {
    t.open--;
    if (save) t.saved = performance.now();
    setTimeout(() => {
      if (t.open || !el.dataset.waits) return;
      delete el.dataset.waits;
      el.removeAttribute('aria-busy');
      el.style.removeProperty('--waits');
    }, save ? 40 : 0);
  };
}

/** Saves on their way to the server, by what they say. */
const saving = new Map();

/**
 * Asks the server (see `send`). A save sent again while the same one is still on its way is a second tap on
 * a slow button: both get the one answer, and the change is made once.
 */
export function api(path, options = {}) {
  const { method = 'GET', body } = options;
  if (method === 'GET' || typeof body === 'string' || body instanceof Blob || body instanceof ArrayBuffer) return send(path, options);
  const key = `${method} ${path} ${JSON.stringify(body)}`;
  if (!saving.has(key)) saving.set(key, send(path, options).finally(() => saving.delete(key)));
  return saving.get(key);
}

/** What the API says of a field, in the words of the form it came from ("ended_at" is no box on the screen). */
const FIELD_SAID = {
  'started_at is not a valid time': 'Check the start time.',
  'ended_at is not a valid time': 'Check the end time.',
  'ended_at must be after started_at': 'Choose an end time after the start time.',
  'first_played_at is not a valid time': 'Check the day you started playing.',
  'last_played_at is not a valid time': 'Check the day you last played.',
  'last_played_at must be after first_played_at': 'Choose a last day after the first.',
  'cover_url must start with http://, https:// or data:image/': 'The cover’s address must start with https://',
};

async function send(path, { method = 'GET', body, raw = false, headers = {}, live = false, opening = false } = {}) {
  // the iPhone app's library after its plan ran out: said before anything is sent, in words that tell what to do
  if (method !== 'GET' && window.vestigoApp?.readOnly) throw Object.assign(new Error('This library is read only.'), { status: 403 });
  let generation = sessionGeneration;
  if (state.household && path === '/auth/logout') return signOut();
  const opts = { method, headers: { ...headers }, credentials: 'same-origin' };
  if (state.household?.device) opts.headers['X-Vestigo-Device'] = state.household.device;
  const view = loadingView;
  const game = OFFLINE_COPIES && gameRequest(path);
  const statusCheck = path === '/auth/status' && method === 'GET';
  if (statusCheck || live) opts.cache = 'no-store';
  // A stalled request must not leave the login form or the first screen
  // disabled forever. Never repeat a password submission automatically.
  if ((statusCheck || opening || path === '/auth/login' || path === '/auth/logout' || path === '/auth/password')
      && typeof globalThis.AbortSignal?.timeout === 'function') {
    opts.signal = AbortSignal.timeout(statusCheck ? 9000 : 15000);
  }
  if (body !== undefined) {
    if (typeof body === 'string') { opts.body = body; opts.headers['Content-Type'] ||= 'text/csv'; } else if (body instanceof Blob || body instanceof ArrayBuffer) { opts.body = body; } else { opts.body = JSON.stringify(body); opts.headers['Content-Type'] = 'application/json'; }
  }
  const keep = method === 'GET' && !raw && OFFLINE_COPIES && !path.startsWith('/captures') && path!=='/librarian/remember-draft';
  const restore = method === 'POST' && /^\/backups\/[^/?]+\/restore(?:\?|$)/.test(path)
    && !/[?&]dry_run=(?:1|true)(?:&|$)/.test(path);
  const finishRestore = restore && prepareOfflineRestore();
  const draftWrite=path==='/librarian/remember-draft' && method==='POST';
  // Small checkpoints can finish during a close. A large batch must use
  // normal fetch because browsers limit outstanding keepalive bodies.
  if (draftWrite && !window.vestigoApp && opts.body?.length<16000) opts.keepalive=true;
  if (draftWrite && typeof globalThis.AbortSignal?.timeout==='function') opts.signal=AbortSignal.timeout(15000);
  const answered = draftWrite ? ()=>{} : tapWaits(method !== 'GET');
  let res;
  try {
    res = await fetch(`/api/v1${path}`, opts);
    // A Household can be enabled on another device between status checks.
    // Retire solo phone reads before an error can fall back to IndexedDB.
    if (generation === sessionGeneration && !state.household && !path.startsWith('/household/') &&
        res.headers.get('X-Vestigo-Household') === '1' && (offlineLibrary || !householdNeedsLiveStatus())) {
      generation = ++sessionGeneration;
      offlineLibrary = null;
      await discardSoloCache();
    }
    if (globalThis.vestigoServerAway(res)) throw new Error(`HTTP ${res.status}`);
  } catch (err) {
    if (restore) throw new Error('Couldn’t confirm the restore. Check your library and recovery copies before trying again.');
    // the proxy stopped waiting, but the server may still be at work on it
    if (method !== 'GET' && (res?.status === 504 || res?.status === 524)) {
      throw Object.assign(new Error('The server took too long to answer. The change may still go through, so check before trying again.'), { offline: true, cause: err });
    }
    // the server is out of reach (away from home): the last answer this page had, with the offline bar
    const copy = keep && !live && !householdNeedsLiveStatus() && await offlineCopy(path);
    if (generation !== sessionGeneration) throw new Error('Session changed');
    // no copy: a plain "can't reach" (never the browser's "Failed to fetch" / "Load failed"); the
    // on-device library has no network between the page and its engine, so its errors stay as they are
    if (!copy && method === 'GET') state.missed = true; // (asked for again when the network is back)
    if (!copy) throw window.vestigoApp?.mode === 'device' ? err : Object.assign(new Error(window.vestigoApp ? 'Can’t reach your server' : 'Can’t reach the server'), { offline: true, cause: err });
    if (view) view.saved = true;
    setOffline(copy.at);
    return copy.data;
  } finally {
    answered();
    if (restore) {
      const refused = res?.status >= 400 && res.status < 500;
      if (finishRestore) finishRestore(refused);
      // Even a lost receipt can follow a commit. Reject earlier reads on
      // both success and uncertainty, without reviving a signed-out session.
      if (!refused && generation === sessionGeneration) {
        generation = ++sessionGeneration;
        clearTabTrail();
      }
    }
  }
  if (generation !== sessionGeneration) throw new Error('Session changed');
  if (globalThis.vestigoProxySignIn(res)) throw Object.assign(new Error('Your sign-in has run out. Reload this page to sign in again.'), { proxySignIn: true });
  if (res.status === 401 && (statusCheck || !path.startsWith('/auth'))) {
    if (state.household || res.headers.has('X-Vestigo-Household')) leaveHousehold('/',false);
    else showSignIn(Boolean(offlineLibrary));
    throw Object.assign(new Error('Login required'), { status: 401 });
  }
  // the service worker answers from its cache when the server is out of reach, and says from when
  const cached = res.headers.get('X-Vestigo-Offline');
  if (cached && (live || state.household || householdNeedsLiveStatus())) throw Object.assign(new Error('Couldn’t confirm your sign-in'), { offline: true });
  if (cached) {
    if (view) view.saved = true;
    setOffline(Number(cached) || Date.now());
  }
  if (raw) return res;
  const data = await res.json().catch(() => {
    if (res.ok && method === 'GET') throw new Error('The server sent an unreadable response. Try again.');
    return res.ok ? null : {};
  });
  if (generation !== sessionGeneration) throw new Error('Session changed');
  // HTTP success alone can be a proxy page or an interrupted body. A
  // committed change may already exist, so never submit it again here.
  if (res.ok && method !== 'GET' && !restore) {
    const stale = res.headers.has('X-Vestigo-Offline') || res.redirected;
    if (path === '/auth/password' && (stale || data?.ok !== true || data.auth_enabled !== Boolean(body?.password))) {
      throw new Error('Couldn’t confirm the password change. Check Settings before trying again.');
    }
    if (path === '/auth/login' && (stale || data?.ok !== true)) throw new Error('Couldn’t confirm sign-in. Check your connection and try again.');
    if (path === '/auth/logout' && (stale || data?.ok !== true)) throw new Error('Couldn’t confirm sign-out');
    if (stale || !data || typeof data !== 'object') throw new Error('Couldn’t confirm the change. Check your library before trying again.');
  }
  if (game && (method === 'PUT' || method === 'PATCH' || method === 'DELETE' || res.status === 404)) {
    const edit = game.confirm(method, res.status, data);
    if (edit) await reviseSavedGames(edit);
  }
  if (!res.ok) throw Object.assign(new Error(data?.error === 'offline' ? 'Offline: this page has not been saved for offline use' : FIELD_SAID[data?.error] || data?.error || `HTTP ${res.status}`), { status: res.status, data, offline: data?.error === 'offline' });
  if (generation !== sessionGeneration) throw new Error('Session changed');
  if (restore) {
    if (data?.ok !== true || typeof data.safety !== 'string' || !data.safety.trim()) {
      throw new Error('Couldn’t confirm the restore. Check your library and recovery copies before trying again.');
    }
  }
  if (view && !cached && method === 'GET') view.live = true;
  if (path === '/auth/logout' && method === 'POST') {
    showSignIn();
  }
  if (statusCheck && data?.household) {
    if (!householdNeedsLiveStatus()) await discardSoloCache();
    if (generation !== sessionGeneration) throw new Error('Session changed');
    if (state.household && state.household.device !== data.household.device) leaveHousehold('/',false);
    return data;
  }
  if (path === '/auth/status' && !cached) {
    if (data?.runtime === 'server' && typeof data.authenticated === 'boolean' && !res.headers.has('X-Vestigo-Household')) allowSoloOffline();
    if (data?.authenticated === false) showSignIn(data.session_ended === true || Boolean(offlineLibrary));
    else if (data?.authenticated === true) beginOfflineSession();
  }
  // A proxy can return a successful response without a usable status.
  // Do not replace a valid offline answer or create access from such a reply.
  if (!state.household && keep && !cached && (!game || game.current()) && (statusCheck ? data?.authenticated === true : data?.authenticated !== false)) keepOffline(path, data);
  return data;
}

// Inside the iOS app a service worker can't run, so with a server the page keeps its own copy of
// each answer (IndexedDB), for when the server is out of reach. The library on the iPhone needs none.
const OFFLINE_COPIES = window.vestigoApp?.mode === 'server' && typeof indexedDB !== 'undefined';
let offlineDb = null;
let offlineOpened = false;
const gameRequest = globalThis.vestigoGameRequests();

// Read only matching lists and detail variants, in a single transaction.
// Failure to update a local copy must not turn a committed edit into an error.
async function reviseSavedGames(edit) {
  const library = offlineLabel('/games');
  if (!library) return;
  let timer;
  try {
    await Promise.race([new Promise(resolve => { timer = setTimeout(resolve, 2000); }), (async () => {
      const db = await openOffline();
      if (!db || offlineLabel('/games') !== library) return;
      await new Promise(resolve => {
        const tx = db.transaction('answers', 'readwrite');
        tx.oncomplete = tx.onabort = resolve;
        const store = tx.objectStore('answers');
        // IndexedDB processes these requests in order in one transaction.
        const prior = store.get(edit.route);
        const keys = store.getAllKeys();
        keys.onsuccess = () => {
          const detail = prior.result?.library === library ? prior.result.data : null;
          for (const key of keys.result) {
            if (!edit.matches(key)) continue;
            const read = store.get(key);
            read.onsuccess = () => {
              const record = read.result;
              const label = key === '/settings' ? offlineLabel(key) : library;
              if (!label || record?.library !== label || offlineLabel('/games') !== library) return;
              const data = edit.update(key, record.data, detail);
              if (!data) store.delete(key);
              else if (data !== record.data) store.put({...record,data}, key);
            };
          }
        };
      });
    })()]);
  } catch { /* no available storage */ }
  finally { clearTimeout(timer); }
}

// A background badge or sync poll says nothing about the page still on screen.
let loadingView = null;
let sessionGeneration = 0;
let tabStacks = {};
const leftPages = new Map(); // the pages left on the way, by placeKey() (keepLeft)
try { tabStacks = JSON.parse(sessionStorage.getItem('vestigo-tabs') || '{}') || {}; } catch { /* private mode */ }
function clearTabTrail(resumeSettings = false) {
  delete state.memoryDraft;
  delete state.memoryLater;
  delete state.memorySystems;
  delete state.savedMemory;
  try { localStorage.removeItem('vestigo.remember.systems'); } catch { /* storage disabled */ }
  delete state.noteDrafts;
  if (!window.vestigoApp) return;
  tabStacks = {};
  leftPages.clear();
  try { sessionStorage.removeItem('vestigo-tabs'); } catch { /* private mode */ }
  if (window.history?.state?.tab) {
    // After reauthentication return to the settings section, never a
    // previous preview, search, game ID or pending write.
    const section = resumeSettings && current() === '/settings' && /^#[a-z-]+$/.test(location.hash);
    window.history.replaceState({ n:0 }, '', section ? '/settings' + location.hash : '/');
  }
}
// A local cache label, never an authentication credential. Only a live,
// successful status response can open a new offline library.
const offlineKey = 'vestigo-offline-library';
const revisionKey = 'vestigo-offline-revision';
function storedLibrary(key = offlineKey) {
  if (!OFFLINE_COPIES) return null;
  try { return localStorage.getItem(key); } catch { return null; }
}
let offlineLibrary = storedLibrary();
let offlineRevision = storedLibrary(revisionKey);

// Persist the new revision before dispatch. If the app quits after the
// server commits, the next launch cannot read games under their old IDs.
// Keep the previous label in memory only, for an explicit refusal.
function prepareOfflineRestore() {
  if (!OFFLINE_COPIES || !offlineLibrary || offlineLibrary !== storedLibrary()) return null;
  const session = offlineLibrary;
  const previous = storedLibrary(revisionKey);
  const next = Date.now() + '-' + Math.random();
  try { localStorage.setItem(revisionKey, next); }
  catch {
    throw new Error('Couldn’t update the offline library. Check free space before restoring.');
  }
  return refused => {
    if (session !== storedLibrary() || storedLibrary(revisionKey) !== next) return;
    if (refused) {
      try {
        if (previous) localStorage.setItem(revisionKey, previous);
        else localStorage.removeItem(revisionKey);
      } catch { return; }
    }
    offlineRevision = refused ? previous : next;
  };
}

function offlineLabel(path) {
  if (state.household || !offlineLibrary || offlineLibrary !== storedLibrary()) return null;
  if (path === '/auth/status' || path === '/settings') return offlineLibrary;
  if (offlineRevision !== storedLibrary(revisionKey)) return null;
  return offlineRevision ? offlineLibrary + '/' + offlineRevision : offlineLibrary;
}

function beginOfflineSession() {
  if (!OFFLINE_COPIES || offlineLibrary) return;
  const label = Date.now() + '-' + Math.random();
  try { localStorage.setItem(offlineKey, label); offlineLibrary = label; } catch { /* no offline storage */ }
}
// A status denial can arrive before the other requests for Settings.
// Hide the library immediately, even if those responses are still pending.
function showSignIn(sessionEnded = false) {
  endSession(sessionEnded);
  setOffline(null);
  state.sessionEnded = sessionEnded;
  state.needLogin = true;
  render();
}
function endSession(sessionEnded) {
  sessionGeneration++;
  clearTabTrail(sessionEnded);
  if (!OFFLINE_COPIES) return;
  offlineLibrary = null;
  try { localStorage.removeItem(offlineKey); } catch { /* private storage */ }
  // Revoke access before waiting on IndexedDB. The generation check above
  // also stops a read started before sign-out from putting the old data back.
  openOffline().then(db => {
    if (!offlineLibrary) db?.transaction('answers', 'readwrite').objectStore('answers').clear();
  }).catch(() => {});
}
function openOffline() {
  offlineDb ??= new Promise((resolve) => {
    try {
      const r = indexedDB.open('vestigo-offline', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('answers');
      r.onsuccess = () => { offlineOpened = true; resolve(r.result); };
      r.onerror = r.onblocked = () => resolve(null);
    } catch { resolve(null); }
  });
  return offlineDb;
}
async function keepOffline(path, data) {
  const library = offlineLabel(path);
  if (!library) return;
  try {
    const db = await openOffline();
    if (library !== offlineLabel(path)) return;
    db?.transaction('answers', 'readwrite').objectStore('answers').put({ at: Date.now(), data, library }, path);
  } catch { /* a full or private store: no copy, nothing else changes */ }
}
async function offlineCopy(path) {
  const library = offlineLabel(path);
  if (!library) return null;
  // A network timeout cannot interrupt a stalled IndexedDB open or read.
  // Let the user retry even if WebKit never completes the storage request.
  // The first open after a cold start can take seconds on a busy phone: giving
  // up on it early would lock a library that is saved.
  const limit = offlineOpened ? 2000 : 6000;
  let timer;
  try {
    return await Promise.race([
      readOfflineCopy(path, library),
      new Promise(resolve => { timer = setTimeout(() => resolve(null), limit); }),
    ]);
  } finally { clearTimeout(timer); }
}
async function readOfflineCopy(path, library) {
  try {
    const db = await openOffline();
    if (!db) return null;
    return await new Promise((resolve) => {
      const r = db.transaction('answers').objectStore('answers').get(path);
      r.onsuccess = () => resolve(library === offlineLabel(path) && library === r.result?.library ? r.result : null);
      r.onerror = () => resolve(null);
    });
  } catch { return null; }
}

/** A tap the iPhone app answers with a haptic; nothing elsewhere. 'selection': a choice moves on. 'light', 'medium', 'rigid':
 * something is touched, picked up, set down. 'success', 'warning', 'error': how it went. 'ready' is not felt:
 * one is about to follow, and iOS wakes the engine so that it lands on time. An app from before 1.3 has only
 * 'selection', 'light', 'success' and 'warning', and gets the nearest of those.
 */
const NEAREST = { medium: 'light', rigid: 'light', error: 'warning', ready: '' };
export const haptic = (kind) => {
  try {
    const app = window.vestigoApp;
    const k = app?.haptics?.includes(kind) ? kind : NEAREST[kind] ?? kind;
    if (k) app?.haptic?.(k);
  } catch { /* an older app */ }
};

// ---------- toasts / modals ----------
// A previous action can still be focused or hovered when the next save
// arrives. Only the latest Undo or Redo belongs in the live region.
let historyToast = null;
/**
 * A toast: #toasts is a polite live region, so it is announced; errors are repeated in the #alerts
 * region (role=alert). `action` adds a button ({ label, run }), e.g. Undo; such a toast stays 6s, an
 * error 10s with a close button, `ms: Infinity` until closed. Pointing at it or focusing it pauses the timer.
 */
export function toast(msg, { action = null, bad = false, ms, once = false } = {}) {
  if (bad) haptic('error'); else if (action) haptic('success');
  const el = document.createElement('div');
  el.className = `toast${bad ? ' bad' : ''}`;
  const text = document.createElement('span');
  text.className = 'toast-msg';
  text.textContent = msg;
  el.append(text);
  let timer = null;
  let left = ms ?? (bad ? 10000 : action ? 6000 : 3200);
  let since = 0;
  const dismiss = () => {
    if (historyToast?.el === el) historyToast = null;
    clearTimeout(timer);
    if (!el.isConnected) return;
    // keyboard focus on the toast goes back into the page instead of to <body>
    if (el.contains(document.activeElement)) ($('.overlay:not(.closing) .modal') || $('#view h1') || $('#view'))?.focus({ preventScroll: true });
    el.inert = true;
    el.classList.add('out');
    setTimeout(() => el.remove(), 300);
  };
  const start = () => { if (Number.isFinite(left)) { since = Date.now(); timer = setTimeout(dismiss, left); } };
  const pause = () => { if (timer) { clearTimeout(timer); timer = null; left = Math.max(1500, left - (Date.now() - since)); } };
  if (action) {
    const b = document.createElement('button');
    b.type = 'button';
    if (action.label === 'Undo' || action.label === 'Redo') {
      const old = historyToast;
      old?.dismiss();
      old?.el.remove();
      historyToast = { el, dismiss };
    }
    b.className = 'toast-act';
    b.textContent = action.label;
    // A fading action must not sit beside its replacement or move it mid-tap.
    b.addEventListener('click', () => {
      if (!el.isConnected || el.inert) return;
      dismiss();
      el.remove();
      action.run();
    }, { once:true });
    el.append(b);
  }
  if (bad) {
    const x = document.createElement('button');
    x.type = 'button';
    x.className = 'toast-x';
    x.setAttribute('aria-label', 'Dismiss');
    x.innerHTML = icon('x');
    x.addEventListener('click', dismiss);
    el.append(x);
  }
  el.addEventListener('pointerenter', pause);
  el.addEventListener('focusin', pause);
  el.addEventListener('pointerleave', () => { if (!timer && !el.contains(document.activeElement)) start(); });
  el.addEventListener('focusout', (e) => { if (!timer && !el.contains(e.relatedTarget) && !el.matches(':hover')) start(); });
  // the same words again take the place of the toast saying them (five wrong passwords: one "Wrong
  // password", not five stacked), and no more than three stay at once: the oldest go first. One with a
  // button stays, as its button may do something else, unless `once` says it is the same every time
  el.dataset.msg = msg;
  if (once) el.dataset.once = '';
  for (const old of $$('#toasts .toast:not(.out)')) if (old.dataset.msg === msg && (!old.querySelector('.toast-act') || (once && 'once' in old.dataset))) old.remove();
  const shown = $$('#toasts .toast:not(.out)');
  for (const old of shown.slice(0, Math.max(0, shown.length - 2))) if (!old.contains(document.activeElement)) old.remove();
  $('#toasts').append(el);
  if (bad) {
    // the same text twice in a row is still announced: clear first, fill on the next frame
    const al = $('#alerts');
    if (al) { al.textContent = ''; requestAnimationFrame(() => { al.textContent = msg; }); }
  }
  start();
  return { el, dismiss };
}
export const fail = (e) => toast(e?.message || String(e), { bad: true });
export const gameChanged = (e) => e?.data?.details?.code === 'game_changed';
/** fail(), for a change made right on a game's page or its menu. Renamed or removed on another device since: there is nothing to pick again, so the page is drawn as the game is now. */
export function failOnGame(e) {
  if (!gameChanged(e)) return fail(e);
  toast('This game was changed somewhere else, so that was not saved. The page now shows it as it is.', { bad: true });
  rerender();
}

/**
 * What is wrong with one field, said right under it and read aloud, with the field in view and
 * focused. Without a field it clears the form's earlier one.
 * @param {Element} form @param {HTMLElement} [field] @param {string} [text]
 */
export function fieldProblem(form, field, text) {
  form.querySelectorAll('.field-bad').forEach((el) => el.remove());
  form.querySelectorAll('[data-field-bad]').forEach((el) => {
    el.removeAttribute('aria-invalid');
    // (back to the hint it had before, if it had one)
    if (el.dataset.fieldBad) el.setAttribute('aria-describedby', el.dataset.fieldBad); else el.removeAttribute('aria-describedby');
    delete el.dataset.fieldBad;
  });
  if (!field) return;
  // (fields side by side, hours and minutes: under the pair, not between them)
  (field.closest('.field > .row') || field).insertAdjacentHTML('afterend', `<div class="field-bad" role="alert" id="field-bad">${esc(text)}</div>`);
  const hint = field.getAttribute('aria-describedby') || '';
  field.dataset.fieldBad = hint;
  field.setAttribute('aria-invalid', 'true');
  field.setAttribute('aria-describedby', `field-bad${hint ? ` ${hint}` : ''}`);
  form.addEventListener('input', () => fieldProblem(form), { once: true }); // gone as soon as it is being put right
  field.focus({ preventScroll: true });
  field.closest('.field')?.querySelector('.field-bad').scrollIntoView({ block: 'center' });
}

/** Undo toast: `msg` with an Undo button that runs `undo` and then `after` (e.g. a reload of the list). */
export function undoToast(msg, undo, after = () => {}) {
  return toast(msg, { action: { label: 'Undo', run: async () => { try { await undo(); toast('Undone'); after(); } catch (e) { fail(e); } } } });
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([type=hidden]):not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
const visible = (el) => (el.checkVisibility ? el.checkVisibility() : !!el.getClientRects().length);
let modalSeq = 0;

/**
 * The page behind a sheet: screen readers pass it by, it does not scroll, and focus stays out of it (the
 * sheet's backdrop takes the taps). `inert` would do all of that, but it restyles everything on the page
 * each time a sheet opens and closes, which held up every sheet over a long Library.
 */
function holdPage(on) {
  const app = $('#app');
  if (on) {
    if (app.contains(document.activeElement)) document.activeElement.blur();
    app.setAttribute('aria-hidden', 'true');
  } else app.removeAttribute('aria-hidden');
  document.documentElement.style.overflow = on ? 'hidden' : '';
}
// (a phone keyboard's next-field button, Tab from the browser's own bar, a page that redraws itself)
document.addEventListener('focusin', (e) => {
  const sheet = $$('.overlay:not(.closing)').pop();
  if (!sheet || !$('#app').contains(e.target)) return;
  const back = sheet.contains(e.relatedTarget) ? e.relatedTarget : sheet.querySelector('.mh h2');
  if (back) back.focus({ preventScroll: true }); else e.target.blur();
});

/**
 * A dialog (a bottom sheet on a phone). The page behind is out of reach and does not scroll, Tab stays
 * inside, Escape closes the top dialog only, and focus returns to what opened it. It focuses its
 * first field, but on a touch screen its title (no keyboard popping up) unless `autofocus`.
 * `heights: 2`: something to read or pick from, which on an iPhone opens half way up (touch.js twoHeights).
 */
// where focus was last outside a sheet: a sheet opened by a shortcut (N, Ctrl+K) gives it back there
let lastFocus = null;
document.addEventListener('focusin', (e) => { if (e.target instanceof Element && !e.target.closest('.overlay')) lastFocus = e.target; });
// The open sheets, the top one last: how each is left by Back
const sheets = [];
// a field whose words are lost when its sheet goes (a search has nothing to lose, a setting saves itself, Add play keeps its sentence)
const WRITTEN = 'textarea:not([data-kept]), input:not([type=search], [type=checkbox], [type=radio], [type=range], [type=color], [type=file], [role=combobox], [data-search], [data-str], [data-num])';
export function modal({ title, body, foot = '', onMount, onClose, wide = false, autofocus = false, cls = '', heights = 1 }) {
  // a sheet still sliding away goes at once: the new one may reuse its ids
  document.querySelectorAll('.overlay.closing').forEach((o) => o.remove());
  // (a sheet opened by a shortcut has no opener: focus goes back to where it was before, not to the page's top)
  const opener = document.activeElement && document.activeElement !== document.body ? document.activeElement : lastFocus;
  const hid = `mh-${++modalSeq}`;
  const ov = document.createElement('div');
  ov.className = `overlay${cls ? ` ov-${cls}` : ''}`;
  ov.innerHTML = `<div class="modal${cls ? ` ${cls}` : ''}" role="dialog" aria-modal="true" aria-labelledby="${hid}" ${wide ? 'style="width:min(820px,100%)"' : ''}>
    <div class="mh"><h2 id="${hid}" tabindex="-1">${title}</h2><button class="btn ghost icon" data-close aria-label="Close">${icon('x')}</button></div>
    <div class="mb">${body}</div>${foot ? `<div class="mf">${foot}</div>` : ''}</div>`;
  const m = ov.querySelector('.modal');
  const top = () => [...document.querySelectorAll('.overlay:not(.closing)')].pop() === ov;
  const close = () => {
    if (!ov.isConnected || ov.classList.contains('closing')) return;
    // (its save went through while it asked whether to discard: the question goes with it)
    if (asking) for (const s of sheets.slice(sheets.indexOf(sheet) + 1).reverse()) s.close();
    document.removeEventListener('keydown', onKey);
    if (sheets.includes(sheet)) sheets.splice(sheets.indexOf(sheet), 1);
    sheet.drop();
    // a sheet slides back down (and the dimming fades) before it goes; with Reduce Motion it goes at once
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (still) ov.remove();
    else {
      ov.classList.add('closing');
      ov.inert = true;
      const gone = () => ov.remove();
      m.addEventListener('animationend', gone, { once: true });
      setTimeout(gone, 300);
    }
    if (!$('.overlay:not(.closing)')) holdPage(false);
    // back to the opener; if a re-render took it, to the page heading
    const back = opener?.isConnected && opener !== document.body ? opener : ($('.overlay:not(.closing) .modal') || $('#view h1'));
    back?.focus({ preventScroll: true });
    if ((document.activeElement === document.body || ov.contains(document.activeElement)) && !$('.overlay:not(.closing)')) $('#view')?.focus({ preventScroll: true }); // never lost on <body>
    onClose?.(); // (however it was closed: a button, Escape, a tap beside it)
  };
  // Its own buttons close it at once. A tap beside it, a swipe, Escape and Back can be an accident: with
  // something written and not saved, they ask first.
  const written = new Set();
  const saver = () => m.querySelector('.mf .btn.primary');
  let savable = false;
  m.addEventListener('input', (e) => {
    if (cls === 'palette' || !e.target.matches(WRITTEN)) return;
    written.add(e.target);
    savable = !!saver();
  });
  // (a sheet that stays open to show what it made has taken its Save button away: those words are saved)
  const unsaved = () => !(savable && !saver()) && [...written].some((f) => f.isConnected && f.value.trim() && f.value !== f.defaultValue);
  let asking = false;
  const leave = async () => {
    if (asking) return;
    if (unsaved()) {
      asking = true;
      m.style.transform = m.style.height = '';
      ov.style.removeProperty('--shown');
      const go = await confirmBox('It has not been saved.', { title: 'Discard what you typed?', ok: 'Discard', danger: true, cancel: 'Keep editing' });
      asking = false;
      if (!go) { watchBack(); return; }
    }
    close();
  };
  // Back on an Android phone closes the sheet, not the page under it (elsewhere: the popstate listener)
  let watcher = null;
  const sheet = { leave, close, drop: () => watcher?.destroy() };
  const watchBack = () => {
    if (typeof window.CloseWatcher !== 'function' || !matchMedia('(pointer: coarse)').matches || !ov.isConnected || ov.classList.contains('closing')) return;
    sheet.drop();
    watcher = new window.CloseWatcher();
    watcher.onclose = () => { leave(); };
  };
  const onKey = (e) => {
    if (!top()) return;
    if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); leave(); return; }
    // Ctrl+Enter (⌘+Enter on a Mac) anywhere in a sheet: its main button, without tabbing to it
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.defaultPrevented) {
      const go = m.querySelector('.mf .btn.primary, .mf .btn.danger.solid');
      if (go && !go.disabled) { e.preventDefault(); go.click(); }
      return;
    }
    if (e.key !== 'Tab') return;
    const f = [...m.querySelectorAll(FOCUSABLE)].filter(visible);
    if (!f.length) { e.preventDefault(); return; }
    const first = f[0]; const last = f[f.length - 1];
    const a = document.activeElement;
    if (!m.contains(a)) {
      if (!a?.closest('#toasts')) { e.preventDefault(); (f.includes(held) ? held : first).focus(); }
      return;
    }
    if (e.shiftKey && (a === first || !f.includes(a))) { e.preventDefault(); last.focus(); } else if (!e.shiftKey && a === last) { e.preventDefault(); first.focus(); }
  };
  // (words selected with the mouse and let go beside the sheet are no tap beside it, and on a phone the
  // first tap there only puts the keyboard away)
  let down = null; let typing = false;
  ov.addEventListener('pointerdown', (e) => {
    down = e.target;
    typing = e.pointerType !== 'mouse' && unsaved() && !!document.activeElement?.matches(WRITTEN) && m.contains(document.activeElement);
  });
  ov.addEventListener('click', (e) => {
    // (a sheet that is saving is inert: a second tap on its button lands here, and is no tap beside it)
    const beside = e.target === ov && (!down || down === ov) && !m.inert;
    down = null;
    if (e.target.closest('[data-close]')) close();
    else if (beside && typing) document.activeElement?.blur?.();
    else if (beside) leave();
  });
  // a bottom sheet (phone width) follows a drag down from its top bar, and closes past a third of its
  // height or on a quick flick; let go sooner and it springs back
  const mh = m.querySelector('.mh');
  let drag = null;
  mh.addEventListener('pointerdown', (e) => {
    if (!matchMedia('(max-width: 600px)').matches || e.button > 0 || e.target.closest('button:not(.grab), a, input, select, textarea')) return;
    drag = { y: e.clientY, grab: !!e.target.closest('.grab'), far: 0, sheet: sheetFollow(m) };
    mh.setPointerCapture?.(e.pointerId);
    m.classList.add('dragging');
  });
  mh.addEventListener('pointermove', (e) => { if (drag) { drag.far = Math.max(drag.far, Math.abs(e.clientY - drag.y)); drag.sheet.move(e.clientY - drag.y); } });
  const release = (e) => {
    if (!drag) return;
    const { sheet, grab, far } = drag;
    drag = null;
    m.classList.remove('dragging');
    if (grab && far < 6 && e.type === 'pointerup') { sheet.release(true); m.grabbed(); return; }
    if (sheet.release(e.type === 'pointercancel')) { haptic('light'); leave(); }
  };
  mh.addEventListener('pointerup', release);
  mh.addEventListener('pointercancel', release);
  if (window.vestigoApp) dragSheet(m, leave, haptic);
  // a field left as the finger comes down puts the keyboard away and moves the sheet: the button would
  // slip from under it and the tap be lost. So the field keeps the focus until the click, and is left then.
  if (window.vestigoApp) {
    const typingIn = () => { const a = document.activeElement; return a?.matches('textarea, input:not([type=checkbox], [type=radio], [type=range], [type=color], [type=file])') && m.contains(a) ? a : null; };
    const pressed = (e) => (e.target.closest('input, select, textarea') ? null : e.target.closest('button, summary, a[href]'));
    m.addEventListener('mousedown', (e) => { if (pressed(e) && typingIn()) e.preventDefault(); });
    m.addEventListener('click', (e) => {
      const b = e.isTrusted && pressed(e); const field = b && typingIn();
      if (field && !b.closest('.add-alt, .add-found, .say-quick, .say-help, .pal-scope')) { field.blur(); b.focus({ preventScroll: true }); }
    }, true);
  }
  // (a button that is off while it works, such as Test, loses the focus: Tab goes on from it, not from the top)
  let held = null;
  m.addEventListener('focusin', (e) => { held = e.target; });
  document.addEventListener('keydown', onKey);
  sheets.push(sheet);
  document.body.append(ov);
  holdPage(true);
  onMount?.(m, close);
  if (window.vestigoApp && heights === 2) twoHeights(m);
  watchBack();
  // an empty month field reads as empty, not as Chromium's "--------- ----": marked after every way
  // its value can change (typing, a picker, a chip that fills it in)
  const months = () => m.querySelectorAll('input[data-month]').forEach((i) => {
    i.classList.toggle('mo-empty', !i.value);
    if (i.type !== 'month') i.placeholder = 'June 2004'; // (Firefox, and Safari on a Mac: a plain box, see readMonth)
  });
  months();
  for (const ev of ['input', 'change', 'focusout']) m.addEventListener(ev, months);
  m.addEventListener('click', () => setTimeout(months, 0));
  a11y(m);
  // in the iOS app, while you type the sheet's action moves into its header (as a sheet's nav bar has
  // it): the footer is under the keyboard then. It's the footer button's twin, kept in step with it.
  const go = window.vestigoApp && m.querySelector('.mf .btn.primary');
  if (go) {
    const twin = document.createElement('button');
    twin.type = 'button';
    twin.className = 'btn sm primary mh-go';
    twin.tabIndex = -1;
    twin.setAttribute('aria-hidden', 'true'); // the footer button stays the one assistive tech uses
    const copy = () => { twin.textContent = go.textContent.trim(); twin.disabled = go.disabled; twin.hidden = go.hidden; };
    copy();
    new MutationObserver(copy).observe(go, { attributes: true, childList: true, characterData: true, subtree: true });
    twin.addEventListener('mousedown', (e) => e.preventDefault()); // it shows only while a field has the focus: keep it there until the click
    twin.addEventListener('click', () => { if (!go.disabled) { document.activeElement?.blur?.(); go.click(); } });
    m.querySelector('.mh [data-close]')?.before(twin);
  }
  // (the first field that shows: a choice's own field stays hidden until the choice is picked)
  const field = [...m.querySelectorAll('input:not([type=hidden]):not([type=checkbox]):not([type=radio]), select, textarea')].find(visible);
  const h2 = m.querySelector(`#${hid}`);
  // a sheet opened to type in (Add play, search): its field at once, so nothing typed right after the
  // key or tap that opened it is lost (the dialog's name is read with the field)
  if (field && autofocus) field.focus({ preventScroll: true });
  else {
    h2.focus({ preventScroll: true }); // at once: the opener is out of reach now
    if (field && !matchMedia('(pointer: coarse)').matches) {
      setTimeout(() => { if (document.activeElement === h2) field.focus({ preventScroll: true }); }, 50);
      // a key typed before then goes to the field, not to the heading
      h2.addEventListener('keydown', (e) => { if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) field.focus({ preventScroll: true }); }, { once: true });
    }
  }
  return { el: m, close };
}

let sheetAsks = 0;
/**
 * A sheet that needs something from the server first opens only where it was asked for: not over the page
 * you went to meanwhile, nor over another sheet you opened instead.
 * `const wanted = stillWanted(); const x = await api(…); if (!wanted()) return;`
 */
export function stillWanted() {
  const mine = ++sheetAsks;
  const page = location.pathname;
  const open = () => [...document.querySelectorAll('.overlay:not(.closing)')];
  const before = open();
  return () => mine === sheetAsks && page === location.pathname && open().every((o) => before.includes(o));
}

// the button last tapped, and when: iOS asks about something destructive beside the button that does it
let tapped = null;
document.addEventListener('click', (e) => { const el = e.target.closest?.('button, a[href], summary'); tapped = el ? { el, at: performance.now() } : null; }, true);
const askedFrom = () => {
  if (!tapped?.el.isConnected || performance.now() - tapped.at > 1500) return null;
  const r = tapped.el.getBoundingClientRect();
  return r.width && r.height && r.bottom > 0 && r.top < innerHeight ? { x: r.left, y: r.top, width: r.width, height: r.height } : null;
};

export async function confirmBox(message, { ok = 'Confirm', danger = false, title = 'Are you sure?', cancel = 'Cancel' } = {}) {
  // the iPhone app asks with iOS's own alert; an older app, or one that can't show it, leaves it to the page
  if (typeof window.vestigoApp?.ask === 'function') {
    const text = new DOMParser().parseFromString(message, 'text/html').body.textContent.trim();
    const answer = await window.vestigoApp.ask({ title, message: text, ok, danger, cancel, rect: danger ? askedFrom() : null }).catch(() => null);
    if (typeof answer === 'boolean') return answer;
  }
  return new Promise((resolve) => {
    let done = false;
    const m = modal({
      title: esc(title),
      body: `<p class="muted" style="margin:0">${message}</p>`,
      foot: `<button class="btn" data-close>${esc(cancel)}</button><button class="btn ${danger ? 'danger solid' : 'primary'}" data-ok>${esc(ok)}</button>`,
      onMount: (el, close) => el.querySelector('[data-ok]').addEventListener('click', () => { done = true; close(); resolve(true); }),
    });
    const obs = new MutationObserver(() => { if (!document.body.contains(m.el)) { obs.disconnect(); if (!done) resolve(false); } });
    obs.observe(document.body, { childList: true });
  });
}

// ---------- labels and toggle states ----------
let uidSeq = 0;
const uid = (el, prefix) => el.id || (el.id = `${prefix}-${++uidSeq}`);

/** Every `.field > label` names the field's first control; a settings row's title names the row's control. */
export function linkLabels(root) {
  for (const l of root.querySelectorAll('.field > label:not([for])')) {
    const c = l.parentElement.querySelector('input:not([type=hidden]), select, textarea');
    if (c && !c.closest('label')) l.htmlFor = uid(c, 'f');
  }
  for (const row of root.querySelectorAll('.setting')) {
    const t = row.querySelector('.t');
    if (!t) continue;
    for (const c of row.querySelectorAll('input:not([type=hidden]), select, textarea, .seg')) {
      if (c.hasAttribute('aria-label') || c.hasAttribute('aria-labelledby') || c.closest('[role=group]')) continue;
      c.setAttribute('aria-labelledby', uid(t, 'st'));
    }
  }
}

// chips are toggle buttons (aria-pressed), segments radio groups (aria-checked); the state follows `.on`.
// A chip that is a link (the sections bar) is no toggle: aria-current says which page it is
const TOGGLE = '.chip:not([data-quick]):not(a), .seg > button';
const syncToggle = (b) => b.setAttribute(b.matches('.chip') ? 'aria-pressed' : 'aria-checked', String(b.classList.contains('on')));
function toggleStates(root) {
  for (const s of root.querySelectorAll('.seg')) s.setAttribute('role', 'radiogroup');
  for (const b of root.querySelectorAll(TOGGLE)) { if (b.matches('.seg > button')) b.setAttribute('role', 'radio'); syncToggle(b); }
}
new MutationObserver((list) => { for (const m of list) if (m.target.matches?.(TOGGLE)) syncToggle(m.target); })
  .observe(document.documentElement, { attributes: true, attributeFilter: ['class'], subtree: true });
/** Labels and toggle states of everything in `root` (a page or a dialog). */
export function a11y(root) { linkLabels(root); toggleStates(root); }

// arrow keys move along a segmented control, like a radio group
document.addEventListener('keydown', (e) => {
  const b = e.target.closest?.('.seg > [role=radio]');
  if (!b || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
  const all = [...b.parentElement.children].filter((x) => x.matches('button:not([disabled])') && visible(x));
  const next = all[(all.indexOf(b) + (['ArrowLeft', 'ArrowUp'].includes(e.key) ? -1 : 1) + all.length) % all.length];
  e.preventDefault();
  next.focus();
  next.click();
});

// ---------- state / routing ----------
// inside the iOS app: text follows Dynamic Type (html.in-app in app.css)
if (window.vestigoApp) {
  document.documentElement.classList.add('in-app');
  // iOS 17.4 and later draw a real switch for <input type=checkbox switch>, dragged by its thumb and felt as it turns
  if ('switch' in HTMLInputElement.prototype) document.documentElement.classList.add('ios-switch');
  // a library the app opened read-only: open to look at, nothing can change (html.read-only in app.css)
  if (window.vestigoApp.readOnly) document.documentElement.classList.add('read-only');
  // an app screen doesn't zoom: no pinch, and no jump in when a text field takes focus (Dynamic Type sizes the text)
  document.querySelector('meta[name="viewport"]')?.setAttribute('content', 'width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover');
}
// the accessibility text sizes (Dynamic Type in the app, a large browser text size): html.big-type (app.css)
const bigType = () => document.documentElement.classList.toggle('big-type', parseFloat(getComputedStyle(document.documentElement).fontSize) >= 24);
bigType();
addEventListener('resize', bigType);
document.addEventListener('visibilitychange', bigType); // Dynamic Type changed in Settings while the app was away
// ... or over the open app, from Control Center: nothing is told, but a box one rem wide changes its size
if (window.vestigoApp && typeof ResizeObserver === 'function') {
  const rem = document.body.appendChild(Object.assign(document.createElement('i'), { className: 'rem', ariaHidden: 'true' }));
  new ResizeObserver(bigType).observe(rem);
}
// WebKit on iOS shows :active (the pressed look of buttons, tabs and cards) only once a touch listener exists
document.addEventListener('touchstart', () => {}, { passive: true });
export const state = { needLogin: false, authEnabled: false, settings: null, syncing: false, syncNames: [], view: null, offline: null, missed: false, badges: {}, latestYear: new Date().getFullYear(), installPrompt: null };

/**
 * The navigation, in its groups. `path` is the prefix that marks an entry current (Year in review
 * is current for every year); `href` can follow the data. Insights joins the Track group.
 */
const NAV = [
  { path: '/', label: 'Today', icon: 'home', tab: true, group: 'Track' },
  { path: '/library', label: 'Library', icon: 'library', tab: true, group: 'Track', pip: 'dupes', match: /^\/(library|librarian|game\/|franchise|legends\/series|legend\/(series|developers?)\/)/ },
  { path: '/milestones', label: 'Trophies', icon: 'trophy', tab: true, group: 'Track', match: /^\/(milestones|achievements)/ },
  { path: '/stats', label: 'Activity', icon: 'stats', tab: true, group: 'Track', match: /^\/(stats|sessions)$/ },
  { path: '/you', label: 'You', icon: 'user', tab: true, group: 'Track', match: /^\/(you|insights|legends$|legend\/(?!(?:series|developers?)\/)|wrapped)/ },
  { path: '/captures', label: 'Captures', icon: 'captures', group: 'Track', server: true, info: 'captures' },
  // On a wide screen Settings is the one entry below the pages: accounts and the system tools are rows of
  // its list (pages/settings.js), so the sidebar names where you go every day and one way to everything else.
  // (A phone's More page still lists them all, by group.)
  { path: '/accounts', label: 'Accounts', icon: 'accounts', group: 'Setup', under: '/settings' },
  { path: '/settings', label: 'Settings', icon: 'settings', group: 'Setup', foot: true, badge: 'errors', match: /^\/(?:settings|accounts|system|api)$/ },
  { path: '/system', label: 'System', icon: 'system', group: 'Advanced', under: '/settings' },
  { path: '/api', label: 'API', icon: 'code', group: 'Advanced', under: '/settings', server: true }, // (no API to call on the iPhone's own engine)
];
export const NAV_GROUPS = ['Track', 'Setup', 'Advanced'];
/** The palette's modifier key as the keyboard shows it. */
const MOD = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent) ? '⌘' : 'Ctrl ';
/** The navigation entries with their current links (the More page lists them too). */
export const navItems = ({ all = false } = {}) => NAV.filter((n) => !(n.server && state.runtime === 'ios') && (all || !n.info || shows(n.info))).map((n) => ({ ...n, href: typeof n.href === 'function' ? n.href() : n.path }));

/** Go to `path`; focus moves to the new page's heading (`focus: false` leaves it, e.g. a redirect on launch). */
export function navigate(path, { replace = false, focus = true, root = false, back = false, link = false } = {}) {
  // n: how many pages deep from a tab (the iOS app's Back and swipe-back go only that far);
  // tab: which tab's pages these are, so the app's tabs each keep their own (see switchTab)
  const n = root ? 0 : replace ? (history.state?.n || 0) : (history.state?.n || 0) + 1;
  const tab = root ? tabOf(path) : history.state?.tab;
  if (!replace && !root) keepPlace(); // where this page was scrolled to, for Back
  const next = { n, tab };
  if (!root && path.startsWith('/librarian/') && (replace ? history.state?.lrHome : current() === '/librarian')) next.lrHome = true;
  if (replace || root) history.replaceState(next, '', path); else history.pushState(next, '', path);
  if (link && renewed()) return;
  if (back) sliding('pop'); else if (replace || root) slide = null; else sliding('push');
  const moves = !!slide;
  route({ focus });
  if (!moves) window.scrollTo({ top: 0 }); // (a page that slides in starts at its top itself: the one it covers stays where it was)
}

// ---------- the iOS app's tabs: each keeps its own pages and scroll, as a native tab bar does ----------
// A tab's pages are kept as a list of { p: path, y: scroll } (sessionStorage: a reload keeps them).
// Switching back to a tab rebuilds its pages as history entries, so Back and swipe-back still walk them.
/** The tab a path belongs to when nothing says otherwise (a launch, a link from a widget). */
function tabOf(path) {
  const p = path.split('?')[0].replace(/\/+$/, '') || '/';
  if (p === '/more') return '/more';
  return NAV.find((n) => n.tab && (n.match ? n.match.test(p) : n.path === p))?.path || '/more';
}
/** Note how far down this page is, for Back and a reload; in the iOS app also as its tab's page at this depth. */
export function keepPlace() {
  const y = Math.round(window.scrollY);
  // Returning to a long list needs it as long as it was before the old scroll offset can be restored.
  // Save how many rows it held (and how tall the Library's pages were), never what is in them.
  const list = state.longList?.now();
  history.replaceState({ ...history.state, y, list }, '');
  if (!window.vestigoApp) return;
  const tab = history.state?.tab || tabOf(current());
  const n = history.state?.n || 0;
  const stack = (tabStacks[tab] ||= []);
  stack.length = Math.min(stack.length, n + 1);
  // Only persist Settings anchors and the two navigation hints used by
  // Back. Arbitrary URL fragments and transient page state can be private.
  const hash = current() === '/settings' && /^#[a-z][a-z0-9-]*$/.test(location.hash) ? location.hash : '';
  const entry = { p: location.pathname + location.search + hash, y, list, t: barTitle() };
  if (hash && history.state?.set === hash.slice(1)) entry.set = history.state.set;
  if (current().startsWith('/librarian/') && history.state?.lrHome) entry.lrHome = true;
  stack[n] = entry;
  const view = $('#view');
  if (view && !view.hidden) view.place = placeKey();
  try { sessionStorage.setItem('vestigo-tabs', JSON.stringify(tabStacks)); } catch { /* private mode */ }
}
/**
 * A tap on a tab in the iOS app. Another tab: back where you left it (its page and scroll). The tab
 * you're on: from a page below it, back to its first page as you left it; at its first page, to the top.
 */
async function switchTab(href) {
  const here = history.state?.tab || tabOf(current());
  if (href === here) {
    if ((history.state?.n || 0) > 0) { backTo(0); return; }
    // (Sessions is a first page of Activity's too: to its top first, and only then to the charts)
    const first = ROOT_VIEWS.has(state.view);
    if (current() !== href && !(first && window.scrollY > 2)) { tabStacks[href] = []; navigate(href, { root: true, back: !first }); return; }
    window.scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    return;
  }
  keepPlace();
  slide = null;
  const stack = (tabStacks[href] || []).filter(Boolean);
  if (!stack.length) { navigate(href, { root: true, link: true }); return; }
  stack.forEach(({ p, y, list, set, lrHome }, n) => {
    const page = { n, tab: href, y, list };
    if (set) page.set = set;
    if (lrHome) page.lrHome = true;
    if (n === 0) history.replaceState(page, '', p);
    else history.pushState(page, '', p);
  });
  if (renewed()) return;
  await returnToPage();
}

async function returnToPage() {
  const { y, list } = history.state || {}; // (read first: the page notes its own place once it is drawn)
  const pending = route({ focus: true, returning: true });
  const revision = routed; // (renderSeq only moves once a slide has begun)
  await pending;
  if (revision !== routed || state.needLogin) return;
  if (y == null) return;
  if (scrolledOn == null) scrollBack(y, list); else window.scrollTo({ top: scrolledOn });
  scrolledOn = null;
  keepPlace();
}

function current() {
  return location.pathname.replace(/\/+$/, '') || '/';
}

const navActive = (p, path) => {
  if (path === '/') return p === '/';
  if (path === '/more') return !NAV.some((n) => n.tab && navActive(p, n.path));
  const n = NAV.find((x) => x.path === path);
  return n?.match ? n.match.test(p) : p.startsWith(path);
};

/**
 * The sections with pages of their own, and the bar of links above each of their pages: Activity
 * (the charts and the session log) and You (the overview, Insights, Legends, the year); Trophies is a tab of its own.
 */
const SECTIONS = [
  // (Tidy up keeps its first address, /librarian: bookmarks and links to it still work)
  // `tool`: work to do on what the tabs show. Not one of them, so it stands apart and looks like a button
  { label: 'Library', match: /^\/(library|librarian|franchises|legends\/series|legend\/developers\/all)$/,
    items: () => [['/library', 'Games', /^\/library$/], ['/franchises', 'Series', /^\/(franchises|legends\/series)$/], ...(shows('genres') ? [['/legend/developers/all', 'Developers', /^\/legend\/developers\/all$/]] : [])],
    tool: ['/librarian', `${icon('wrench')}Tidy up<span class="badge accent hide" id="dupe-badge"></span>`] },
  { label: 'Trophies', match: /^\/(milestones|achievements)$/, items: () => [['/milestones', 'Trophy case', /^\/milestones$/], ...(shows('achievements') ? [['/achievements', 'Achievements', /^\/achievements$/]] : [])] },
  { label: 'Activity', match: /^\/(stats|sessions)$/, items: () => [['/stats', 'Charts', /^\/stats$/], ['/sessions', 'Sessions', /^\/sessions$/]] },
  { label: 'You', match: /^\/(you|insights|legends$|legend\/(?!(?:series|developers?)\/)|wrapped)/, items: () => [['/you', 'Overview', /^\/you$/], ['/insights', 'Insights', /^\/insights$/],
    ['/legends', 'Legends', /^\/legends?(\/|$)/], [`/wrapped/${state.latestYear || new Date().getFullYear()}`, window.vestigoApp ? 'Year' : 'Year in review', /^\/wrapped/]] },
];
/** The section bar for path `p`, or ''. */
function sectionBar(p) {
  const sec = SECTIONS.find((x) => x.match.test(p));
  const items = sec?.items() || [];
  if (items.length < 2) return '';
  const here = (on) => (on ? ' aria-current="page"' : '');
  const tool = sec.tool ? `<a class="btn subnav-tool" href="${sec.tool[0]}" data-link${here(p === sec.tool[0])}>${sec.tool[1]}</a>` : '';
  return `<nav class="subnav" aria-label="${sec.label}"><div class="chips">${items.map(([href, label, re]) => `<a class="chip${re.test(p) ? ' on' : ''}" href="${href}" data-link${here(re.test(p))}>${label}</a>`).join('')}</div>${tool}</nav>`;
}

/**
 * On an iPhone the tabs are a segmented control right under the page's large title; on wider screens and in a
 * browser they are above it. Either way they are never below what a page says about itself: that is longer on
 * one page than on the next, and the tab you tapped moved away from under your finger.
 */
const tabsUnderTitle = () => !!window.vestigoApp && matchMedia('(max-width: 600px), (max-width: 1000px) and (max-height: 500px) and (pointer: coarse)').matches;

/** Move the highlight in the sidebar and tab bar (the shell stays: rebuilding it would drop focus and the leaving view). */
function markNav(p) {
  // in the iOS app the tab bar shows the tab these pages belong to (a page pushed from Today keeps Today lit)
  const tab = window.vestigoApp && history.state?.tab;
  $$('.side-nav a, .side-foot a, .tabbar a, .topbar .top-more').forEach((a) => {
    const on = tab && a.closest('.tabbar') ? a.dataset.nav === tab : navActive(p, a.dataset.nav);
    a.classList.toggle('active', on);
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
}

function shell() {
  const p = current();
  const items = navItems({ all: true }); // (built once: a kind of information turned off later is hidden by its mark)
  const link = (n, cls, inner) => {
    const on = navActive(p, n.path);
    return `<a class="${cls}${on ? ' active' : ''}" href="${n.href}" data-link data-nav="${n.path}"${n.info ? ` data-info="${n.info}"` : ''}${on ? ' aria-current="page"' : ''}>${inner}</a>`;
  };
  const badge = (n) => (n.badge ? `<span class="badge ${n.badge === 'errors' ? 'bad' : 'warn'} hide" id="${n.badge === 'errors' ? 'err-badge' : 'tidy-badge'}"></span>` : '');
  // the skip link comes first, so the first Tab offers it; #view takes focus from script (tabindex -1)
  return `<div class="shell">
    <a class="skip" href="#view">Skip to content</a>
    <aside class="side">
      ${brand({ sub: true })}
      ${window.vestigoApp ? `<button class="btn icon ghost side-fold" type="button" data-action="fold" aria-expanded="true" aria-label="Hide sidebar">${icon('sidebar')}</button>` : ''}
      <button class="side-search" data-action="palette" aria-keyshortcuts="${MOD === '⌘' ? 'Meta+K' : 'Control+K'}">${icon('search')}<span class="grow">Search games…</span><kbd>${MOD}K</kbd></button>
      <nav class="side-nav" aria-label="Main">
        ${items.filter((n) => n.group === NAV_GROUPS[0]).map((n) => link(n, 'nav-link', `${icon(n.icon)}${n.label}`)).join('')}
      </nav>
      <div class="side-foot col">
        ${profile()}
        ${items.filter((n) => n.foot).map((n) => link(n, 'nav-link', `${icon(n.icon)}${n.label}${badge(n)}`)).join('')}
        <button class="btn" data-action="sync-all" id="sync-all-btn">${icon('sync')}<span class="lbl">Sync all</span></button>
      </div>
    </aside>
    <header class="topbar">
      <button class="btn icon ghost top-back" data-action="back" aria-label="Back" hidden>${icon('back')}<span class="bl" aria-hidden="true"></span></button>
      <div class="top-title grow" hidden></div>
      ${profile(true)}
      ${brand({ cls: 'grow' })}
      <button class="btn icon ghost top-add" data-action="add-play" aria-label="Add play" title="Add play" hidden>${icon('plus')}</button>
      <button class="btn icon ghost" data-action="palette" aria-label="Search" title="Search">${icon('search')}</button>
      <button class="btn icon ghost" data-action="sync-all" aria-label="Sync all" title="Sync all">${icon('sync')}</button>
      <a class="btn icon ghost top-more${navActive(p, '/more') ? ' active' : ''}" href="/more" data-link data-nav="/more" aria-label="Settings and more" title="Settings and more"${navActive(p, '/more') ? ' aria-current="page"' : ''}>${icon('settings')}<span class="pip hide" aria-hidden="true"></span></a>
    </header>
    <div class="offline-bar" id="offline-bar" role="status"></div>
    <main class="main" id="view" tabindex="-1"></main>
    <section class="timer-bar" id="timer-bar" aria-label="Play timer"></section>
    <nav class="tabbar" aria-label="Tabs">
      ${items.filter((n) => n.tab).map((n) => link(n, '', `${icon(n.icon)}<span>${n.label}</span>${n.pip === 'dupes' ? '<i class="lr-pip hide" aria-hidden="true"></i>' : ''}`)).join('')}
    </nav>
  </div>`;
}

/**
 * What the shell shows of the session, updated in place (the shell is built once per sign-in, so
 * focus, the sync spinner and the sidebar's scroll survive every navigation and a password change).
 */
function syncShell() {
  const foot = $('#app .side-foot');
  const out = foot?.querySelector('[data-action="logout"]');
  if (state.authEnabled && !out) foot.insertAdjacentHTML('beforeend', `<button class="btn ghost sm" data-action="logout">${icon('logout')}Sign out</button>`);
  if (!state.authEnabled) {
    foot?.querySelector('.logout-warning')?.remove();
    out?.remove();
  }
}

// tab titles; game and wrapped pages set their own once they know the title / year
const PAGE_TITLES = {
  dashboard: '', library: 'Library', librarian: 'Tidy up', libraryReview: 'Check hours', remember: 'Remember old games', game: '', sessions: 'Sessions', stats: 'Activity', insights: 'Insights', milestones: 'Trophy case', secrets: 'Secret trophies', achievements: 'Achievements', legends: 'Legends', legend: '', franchises: 'Series', developers: 'Developers', franchise: '', duplicates: 'Duplicates', history: 'Date old games', fixes: 'Recent fixes',
  tidy: 'Fill in dates and statuses', tidycheck: 'Fill in dates and statuses', tidygame: 'Check this game',
  captures: 'Captures', month: 'Month in review', accounts: 'Accounts', settings: 'Settings', apidocs: 'API', system: 'System', more: 'More', you: 'You',
};

const ROUTES = [
  [/^\/$/, 'dashboard'],
  [/^\/library$/, 'library'],
  [/^\/librarian$/, 'librarian'],
  [/^\/librarian\/review$/, 'libraryReview'],
  [/^\/librarian\/remember$/, 'remember'],
  [/^\/game\/(\d+)$/, 'game'],
  [/^\/sessions$/, 'sessions'],
  [/^\/stats$/, 'stats'],
  [/^\/insights$/, 'insights'],
  [/^\/wrapped\/(\d{4})$/, 'wrapped'],
  [/^\/wrapped\/(month|\d{4}-(?:0[1-9]|1[0-2]))$/, 'month'],
  [/^\/milestones$/, 'milestones'],
  [/^\/achievements$/, 'achievements'],
  [/^\/legends$/, 'legends'],
  [/^\/legend\/developers\/all$/, 'developers'], // (before a legend: the list of studios)
  [/^\/legend\/([a-z]+)\/([^/]+)$/, 'legend'],
  [/^\/legends\/series$/, 'franchises'],
  [/^\/franchises$/, 'franchises'], // (before Legends: the list of series, and a series)
  [/^\/franchise\/([^/]+)$/, 'franchise'],
  [/^\/librarian\/duplicates$/, 'duplicates'],
  [/^\/accounts$/, 'accounts'],
  [/^\/settings$/, 'settings'],
  [/^\/api$/, 'apidocs'],
  [/^\/system$/, 'system'],
  [/^\/librarian\/dates$/, 'history'],
  [/^\/librarian\/fixes$/, 'fixes'],
  [/^\/librarian\/checkup$/, 'tidy'],
  [/^\/librarian\/checkup\/check\/([a-z-]+)$/, 'tidycheck'],
  [/^\/librarian\/checkup\/game\/(\d+)$/, 'tidygame'],
  [/^\/captures$/, 'captures'],
  [/^\/more$/, 'more'],
  [/^\/you$/, 'you'],
];

// What a page looks like while it is on its way: its own name (known already), then its own shapes - covers
// where covers come, rows where rows come - so the page fills in rather than being swapped for another.
// Out of reach and aria-hidden; #view is aria-busy meanwhile. Every grey mark is a .skel.
const sk = (w, h = 12, style = '') => `<div class="skel" style="width:${typeof w === 'number' ? `${w}px` : w};height:${h}px;${style}"></div>`;
const skLines = (...w) => `<div class="sk-lines">${w.map((x) => sk(x)).join('')}</div>`;
const skCard = (inner, cls = '') => `<div class="card sk-card ${cls}">${inner}</div>`;
const skCover = (w) => `<div class="skel sk-cover"${w ? ` style="width:${w}px"` : ''}></div>`;
const skRows = (n, thumb = skCover(30)) => `<div class="sk-rows">${Array.from({ length: n }, (_, i) => `<div>${thumb}<div class="grow">${skLines(`${[52, 38, 61, 44][i % 4]}%`, `${[34, 46, 28, 40][i % 4]}%`)}</div>${sk(44)}</div>`).join('')}</div>`;
const skKpis = (n) => `<div class="kpis">${`<div class="kpi">${skLines('46%')}${sk('64%', 24, 'margin:12px 0')}${skLines('56%')}</div>`.repeat(n)}</div>`;
const skBars = (n) => `<div class="sk-bars">${Array.from({ length: n }, (_, i) => `<i class="skel" style="height:${[38, 62, 45, 80, 57, 30, 70, 92, 50, 66][i % 10]}%"></i>`).join('')}</div>`;
const skTiles = (n) => `<div class="lib-grid">${`<div>${skCover()}</div>`.repeat(n)}</div>`;
const skTexts = (n) => `<div class="sk-grid">${skCard(skLines('34%', '94%', '71%')).repeat(n)}</div>`;
const skArt = (n) => `<div class="sk-grid">${`<div class="skel sk-art"></div>`.repeat(n)}</div>`;
const SKELETONS = {
  dashboard: () => `<div class="sk-brief">${sk(110)}${sk('min(100%, 520px)', 26)}${sk('min(78%, 400px)', 26)}${sk('min(60%, 300px)')}</div>
    ${skCard(`${sk(150, 16)}<div class="sk-pick">${skCover(112)}<div class="grow">${sk('55%', 18)}${skLines('70%', '84%', '48%')}${sk('min(100%, 180px)', 40, 'border-radius:12px;margin-top:18px')}</div></div>`)}
    <div class="grid grid-main">${skCard(`${sk(120, 16)}${skRows(3)}`)}${skCard(`${sk(100, 16)}${skBars(7)}`)}</div>`,
  library: () => `${sk('100%', 42, 'margin-bottom:22px')}${skTiles(12)}`,
  sessions: () => skCard(skRows(8)),
  achievements: () => `${skCard(`${sk(150, 34)}${sk('60%', 8, 'margin:16px 0')}${skLines('40%', '30%')}`)}${skCard(`${sk(140, 16)}${skRows(6, sk(36, 36))}`)}`,
  game: () => `<div class="hero sk-hero"><div class="in">${skCover()}<div class="grow">${sk(80)}${sk('62%', 24)}${skLines('88%', '54%')}${sk(150, 32)}</div></div></div>
    <div class="grid grid-main">${skCard(`${sk(110, 16)}${skRows(3, sk(30, 30))}`)}${skCard(`${sk(130, 16)}${skLines('90%', '70%', '80%')}`)}</div>`,
  stats: () => `${skKpis(5)}${skCard(`${sk(150, 16)}${skBars(24)}`)}`,
  insights: () => `${sk(110, 18, 'margin-bottom:16px')}${skTexts(6)}`,
  milestones: () => skCard(`${sk(130)}${sk(170, 46)}${skLines('min(70%, 420px)')}<div class="sk-cups">${`<div>${sk(56, 56, 'border-radius:50%')}${sk(70)}</div>`.repeat(8)}</div>`),
  wrapped: () => skArt(6),
  franchises: () => skArt(6),
  franchise: () => `<div class="skel sk-art wide"></div>${skCard(`${sk(140, 16)}<div class="sk-strip">${skCover(84).repeat(10)}</div>`)}`,
  accounts: () => `<div class="grid grid-2">${skCard(`${skRows(1, sk(38, 38))}${sk('70%', 34)}`).repeat(4)}</div>`,
  settings: () => `${sk('100%', 42, 'margin-bottom:22px')}${skCard(skRows(3, sk(30, 30))).repeat(3)}`,
  default: () => skCard(`${sk(150, 16)}${skRows(5, sk(34, 34))}`),
};
Object.assign(SKELETONS, { month: SKELETONS.wrapped, legends: SKELETONS.franchises, developers: SKELETONS.franchises, legend: SKELETONS.franchise, more: SKELETONS.settings, you: SKELETONS.insights });
/** A page's loading shape without its title: for the part of a page that is still on its way. */
export const loadingShape = (name) => `<div class="sk" aria-hidden="true" inert>${SKELETONS[name]()}</div>`;
/** `p`: the address. The page's tabs stand where they will be (above its name; in the app, under it). */
function skeleton(name, p) {
  const called = name === 'wrapped' ? `${p.split('/')[2]} in review` : PAGE_TITLES[name];
  const tabs = isPushed(name) ? '' : sectionBar(p);
  const under = tabsUnderTitle() ? tabs : '';
  const title = called ? `<div class="page-h"><div class="grow"><div class="sk-title">${esc(called)}</div>${under}${sk('min(60%, 260px)', 12, 'margin-top:10px')}</div></div>` : under;
  return `<div class="sk" aria-hidden="true" inert>${under ? title : tabs + title}${(SKELETONS[name] || SKELETONS.default)()}</div>`;
}

/**
 * A fresh, hidden #view for the next page. The one on screen stays (dimmed after a moment, inert, its
 * ids dropped so the new page's lookups only find its own nodes) until the new page has rendered; a
 * view that never showed (an earlier navigation still loading) is thrown away.
 */
function beginView() {
  const prev = $('#view');
  keepLeft(prev);
  if (prev?.hidden) prev.remove();
  else if (prev) {
    // It is on screen for 150ms at most. Making it inert would restyle everything on it, so it gives up its
    // focus here instead, and the click guard below keeps it from acting.
    if (prev.contains(document.activeElement)) document.activeElement.blur();
    prev.removeAttribute('id');
    prev.querySelectorAll('[id]').forEach((el) => { if (window.vestigoApp) el.dataset.was = el.id; el.removeAttribute('id'); });
    prev.setAttribute('aria-hidden', 'true');
    prev.classList.add('leaving');
  }
  const view = document.createElement('main');
  view.className = 'main';
  view.id = 'view';
  view.tabIndex = -1;
  view.hidden = true;
  view.setAttribute('aria-busy', 'true');
  $('#app .tabbar').before(view);
  return view;
}
// a page being left takes no more taps
window.addEventListener('click', (e) => {
  if (!e.target.closest?.('.main.leaving') || e.target.closest('.main.back a[data-link]')) return; // (a page come back to opens its links at once)
  e.preventDefault();
  e.stopImmediatePropagation();
}, true);
function showView(view) {
  if (!view.isConnected) return;
  const back = $('#app .main.back');
  // (scrolled meanwhile: it goes on from there, not from where it was left)
  if (back) scrolledOn = back.touched.signal.aborted && Math.abs(window.scrollY - back.shownAt) > 2 ? window.scrollY : null;
  $$('#app .main.leaving').forEach((v) => v.remove());
  view.hidden = false;
}

// ---------- the iOS app: a page you come back to is there at once ----------
// A page left for a deeper one, or for another tab, is kept as it stood. Coming back puts it on screen in
// the same moment (WebKit's swipe back would show the page being left once more, and a tab the last tab's),
// and the page drawn anew takes its place. Only the last few are kept.
const LEFT = 5;
let scrolledOn = null; // where a page shown this way was scrolled to before the new one took over
const placeKey = () => `${history.state?.tab} ${history.state?.n || 0} ${current()}`;
/** What app.css says of an #id it says of a kept page's [data-was=id] too: without its ids a page is laid out differently. */
let wasStyles = false;
function styleKept() {
  if (wasStyles) return;
  wasStyles = true;
  const copy = (rules) => [...rules].map((r) => {
    if (r.selectorText) {
      const was = r.selectorText.replace(/#(?!app\b|view\b)([\w-]+)/g, ':is([data-was="$1"], #_)'); // (#_: as weighty as an id)
      return was === r.selectorText ? '' : `${was}{${r.style.cssText}}`;
    }
    const inner = r.cssRules && r.conditionText !== undefined ? copy(r.cssRules) : '';
    return inner && `@${r instanceof CSSMediaRule ? 'media' : 'supports'} ${r.conditionText}{${inner}}`;
  }).join('');
  try {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync([...document.styleSheets].map((s) => copy(s.cssRules)).join(''));
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  } catch { /* an older iOS: a kept page is a little off until the new one is there */ }
}
function keepLeft(view) {
  if (!window.vestigoApp || !view || view.hidden || !view.place || view.getAttribute('aria-busy') === 'true') return;
  styleKept();
  leftPages.delete(view.place);
  leftPages.set(view.place, { view, add: !!view.querySelector('.fab, #g-log'), title: barTitle() });
  if (leftPages.size > LEFT) leftPages.delete(leftPages.keys().next().value);
}
/** Put the page as it was left on screen, in place of the one on its way out. */
function showLeft() {
  const key = placeKey();
  const kept = leftPages.get(key);
  leftPages.delete(key);
  if (kept?.view.day !== drawnOn) return null; // (yesterday's Today is not today's)
  const { view } = kept;
  $$('#app .main.leaving').forEach((v) => v.remove());
  view.classList.add('back', 'measured'); // (measured as long as it stands in: rows that guess their height move the rest)
  $('#view').before(view);
  window.scrollTo({ top: history.state?.y || 0 });
  view.shownAt = window.scrollY;
  view.touched = untilTouched();
  return kept;
}

/** After a link or Back: the new page's heading takes focus, so a screen reader starts there and Tab goes on from it. */
function focusPage(view) {
  const h = view.querySelector('h1');
  if (h) h.tabIndex = -1;
  (h || view).focus({ preventScroll: true });
}

const offlineState = () => {
  // the iPhone app with a server: the phone may be online and only the server out of reach (away from home)
  const server = window.vestigoApp?.mode === 'server' && navigator.onLine;
  // copies of pages are kept only by the service worker (https or localhost) or the app: in a browser on
  // plain http (the usual install on a home network) there are none, and the device itself is online
  const kept = !!navigator.serviceWorker?.controller || OFFLINE_COPIES;
  const unreachable = !server && navigator.onLine;
  waitForServer();
  return `<div class="empty" data-offline-state><div class="em-ic">${icon('offline')}</div><h2>${server ? 'Can’t reach your server' : unreachable ? `Can’t reach your ${BRAND.name} server` : 'You’re offline'}</h2>
  <p style="max-width:440px;margin:0 auto 16px">${server ? `This page hasn’t been opened on this ${DEVICE} yet, so there’s no copy of it. Pages you opened before keep showing their last data.`
    : kept ? 'This page has not been saved for offline use yet. Pages you opened while online keep showing their last data.'
      : unreachable ? `${BRAND.name} isn’t answering right now: it may be restarting, or the computer it runs on may be off. This page opens again by itself as soon as it answers.`
        : 'This page opens again by itself when you’re back online.'}</p>
  <button class="btn" data-action="retry">Try again</button></div>`;
};
/** A sign-in page in front of the server wants to be seen first, and only a full page load shows it. */
const proxySignInState = () => `<div class="empty"><div class="em-ic">${icon('info')}</div><h2>Sign in again</h2>
  <p style="max-width:440px;margin:0 auto 16px">The sign-in page in front of your ${BRAND.name} server needs you again. This page opens after that.</p>
  <button class="btn primary" data-reload>Sign in</button></div>`;
async function proxyWantsSignIn() {
  try {
    return globalThis.vestigoProxySignIn(await fetch('/api/v1/health', { cache: 'no-store', redirect: 'manual', signal: AbortSignal.timeout(9000) }));
  } catch { return false; }
}
// while a page says the server is out of reach, ask it now and then, and open the page once it answers
let serverWait = null;
function waitForServer() {
  if (serverWait) return;
  // the browser reports a redirect to another site as a lost connection too: tell the two apart once
  proxyWantsSignIn().then((wants) => { if (wants && $('#view [data-offline-state]')) $('#view').innerHTML = proxySignInState(); });
  serverWait = setInterval(async () => {
    if (!$('#view [data-offline-state]')) { clearInterval(serverWait); serverWait = null; return; }
    try {
      const r = await fetch('/api/v1/health', { cache: 'no-store' });
      if (r.ok && !r.headers.get('X-Vestigo-Offline')) { clearInterval(serverWait); serverWait = null; rerender(); }
    } catch { /* still out of reach */ }
  }, 4000);
}

// ---------- the iOS app's top bar: a page below a tab gets its title and a Back chevron ----------
/** Pages a tab (or the gear's More) opens directly: the logo stays, no Back. */
const ROOT_VIEWS = new Set(['dashboard', 'library', 'franchises', 'developers', 'librarian', 'milestones', 'achievements', 'stats', 'sessions', 'you', 'insights', 'legends', 'wrapped', 'more']);
/** Where Back goes from a page opened with nothing behind it (a link from a widget, a reload). */
const PARENT = { secrets: '/milestones', tidy:'/librarian', tidycheck:'/librarian/checkup', tidygame:'/librarian/checkup', libraryReview:'/librarian', duplicates:'/librarian', history:'/librarian', remember:'/librarian', fixes:'/librarian', game: '/library', franchise: '/franchises', legend: '/legends', wrapped: '/stats', month: '/wrapped' };
/** The same for the page on screen: a series or a studio goes back to its own list in Library, not to Legends. */
const parentPage = () => (/^\/legend\/series\//.test(current()) ? '/franchises' : /^\/legend\/developer\//.test(current()) ? '/legend/developers/all' : PARENT[state.view]) || '/more';
/** The page's name as the iOS bar shows it ("Today" for the first page, whose own heading is a sentence). */
function barTitle() {
  const section = current() === '/settings' && $('#set-h1')?.textContent;
  if (section) return section;
  const t = document.title.replace(new RegExp(`( · )?${APP}$`), '');
  return t || NAV.find((n) => n.path === '/')?.label || 'Today';
}
/** Names for PARENT's pages (Back from a page opened with nothing behind it). */
const PARENT_LABEL = { '/milestones': 'Trophy case', '/librarian':'Tidy up', '/library': 'Library', '/franchises': 'Series', '/legend/developers/all': 'Developers', '/legends': 'Legends', '/stats': 'Activity', '/wrapped': 'Year', '/more': 'More' };
/** The iOS Back button's label: the page Back goes to, or plain "Back" when that name is long (as UIKit does). */
function backLabel() {
  const n = history.state?.n || 0;
  const t = n > 0 ? tabStacks[history.state?.tab]?.[n - 1]?.t : PARENT_LABEL[parentPage()];
  return t && t.length <= 12 ? t : 'Back';
}
/** In the iOS app: a page below a tab's first page (Back in the bar; no section chips or in-page Back). */
const isPushed = (name) => !!window.vestigoApp && !!name && (!ROOT_VIEWS.has(name) || (history.state?.n || 0) > 0);
let chromeAt = null; // the page the bar speaks for
const chromeKey = () => `${current()} ${history.state?.tab} ${history.state?.n || 0}`;
/** `loading`: the page is still on its way in, with only its placeholder on screen. */
function appChrome(name, loading = false, kept = null) {
  if (!window.vestigoApp || (loading && chromeAt === chromeKey())) return;
  chromeAt = chromeKey();
  const bar = $('#app .topbar');
  if (!bar) return;
  const pushed = isPushed(name);
  const back = bar.querySelector('.top-back');
  const title = bar.querySelector('.top-title');
  back.hidden = !pushed;
  // as an iOS navigation bar: no logo, the page's name once its large heading has scrolled away
  title.hidden = false;
  bar.querySelector('.brand').hidden = true;
  // (a game or series says its name once it is here)
  title.textContent = kept ? kept.title : loading && name !== 'dashboard' && name !== 'wrapped' && !PAGE_TITLES[name] ? '' : barTitle();
  bar.classList.toggle('pushed', pushed);
  bar.classList.toggle('under', window.scrollY > 2);
  // a page's floating + becomes a + in the bar, as iOS apps have it: it never covers the page
  bar.querySelector('.top-add').hidden = kept ? !kept.add : !$('#view :is(.fab, #g-log)');
  watchTitle(bar, title, true, kept?.view);
  appCanGoBack();
}
/** Swipe-back follows the same rule as Back: only as far as the pages opened from this tab (also after a page pushes a step of its own). */
export function appCanGoBack() {
  // A Settings pane pushes a step without drawing the page again (left alone while a step is being taken back)
  if (Date.now() - staying >= 1000) depth = history.state?.n || 0;
  // (for the app's own bars: which tab's pages these are, and how deep)
  if (window.vestigoApp) $('#app .topbar')?.setAttribute('data-at', `${history.state?.tab || ''} ${history.state?.n || 0}`);
  // A Settings pane pushes a step without rerendering the whole page.
  const back = window.vestigoApp && $('#app .top-back');
  // (beside the sidebar only this Back shows, and not on a page the sidebar itself opens)
  back?.closest('.topbar').classList.toggle('stepped', !back.hidden && !document.querySelector(`#app .side a[href="${CSS.escape(location.pathname)}"]`));
  if (back && !back.hidden) {
    const label = backLabel();
    back.querySelector('.bl').textContent = label;
    back.setAttribute('aria-label', label === 'Back' ? 'Back' : `Back to ${label}`);
  }
  // hasBack: the bar shows Back with nothing behind it in history (a page opened from elsewhere); the app's edge swipe then taps it
  try { window.vestigoApp?.nav?.({ canGoBack: (history.state?.n || 0) > 0, hasBack: !!document.querySelector('#app .top-back:not([hidden])') }); } catch { /* an older app */ }
}
/** As an iOS large title: the bar's small title only shows once the page's own heading has
 *  scrolled up under the bar, so the name is never on screen twice. */
let titleWatch = null;
function watchTitle(bar, title, pushed, view = null) {
  titleWatch?.disconnect(); titleWatch = null;
  const h = pushed && (view ? view.querySelector('h1') : $('#view :is(h1, .sk-title)'));
  title.classList.toggle('shown', pushed && !h);
  if (!h || typeof IntersectionObserver !== 'function') { if (h) title.classList.add('shown'); return; }
  // During navigation the bar can still be above the viewport. Only its visible
  // portion occludes the heading. Negate the number, never prefix a signed string.
  const bottom = bar.getBoundingClientRect().bottom;
  const below = Number.isFinite(bottom) ? Math.max(0, Math.round(bottom)) : 0;
  titleWatch = new IntersectionObserver(([e]) => title.classList.toggle('shown', !e.isIntersecting && e.boundingClientRect.top < below),
    { rootMargin: `${-below}px 0px 0px 0px` });
  titleWatch.observe(h);
}

let backTapped = false; // Back in the bar, not the swipe: only it slides the page here
function goBack() {
  if ((history.state?.n || 0) > 0) backTo(history.state.n - 1); else navigate(parentPage(), { root: true, back: true });
}

let tapGone;
/** Slide back to the page `n` deep in this tab: 0 is the tab's first. */
export function backTo(n) {
  const steps = (history.state?.n || 0) - n;
  if (steps < 1 || backTapped) return; // (tapped twice: the first tap is still on its way)
  backTapped = true;
  history.go(-steps);
  clearTimeout(tapGone);
  tapGone = setTimeout(() => { backTapped = false; }, 600);
}
/** The names of the pages under this one, the nearest first: the app's menu on a held Back. */
export const pagesBelow = () => Array.from({ length: history.state?.n || 0 }, (_, i) => tabStacks[history.state.tab]?.[i]?.t || 'Back').reverse();

// ---------- the iPad app's window ----------
if (window.vestigoApp) ipad();
// a window dragged past the width of a phone's layout: the section's tabs go where that layout has them,
// and the bar's title waits for the heading to pass under the bar as it is now
let tabsWereUnder = tabsUnderTitle(); let lookAgain = null;
if (window.vestigoApp) addEventListener('resize', () => {
  const view = $('#view');
  const bar = view?.querySelector('.subnav');
  if (tabsUnderTitle() !== tabsWereUnder) {
    tabsWereUnder = !tabsWereUnder;
    const head = tabsWereUnder && view?.querySelector(':scope > .page-h h1, :scope > .wr > .wr-head h1');
    if (bar && !view.querySelector(':scope > .sk')) (head || view).insertAdjacentElement(head ? 'afterend' : 'afterbegin', bar);
  }
  clearTimeout(lookAgain);
  lookAgain = setTimeout(() => {
    const top = $('#app .topbar');
    if (top) watchTitle(top, top.querySelector('.top-title'), true);
  }, 300);
});

// ---------- the iOS app's page moves: a page opened slides in over the one before it, Back slides it away ----------
// (WebKit draws its own swipe-back, and a tab only switches: neither slides here)
let depth = 0; // how many pages deep the page on screen is (history.state.n)
let slide = null; // { way: 'push' | 'pop', y }: the next page's move, used once
const sliding = (way, y = 0) => {
  slide = window.vestigoApp && typeof document.startViewTransition === 'function'
    && matchMedia('(prefers-reduced-motion: no-preference)').matches ? { way, y } : null;
};
/**
 * Begin the move waiting in `slide`: the page as it stands is pictured before the next one takes its
 * ids (a leaving page loses its styles with them), and the screen holds until `swapPage` has the new one.
 */
async function startMove() {
  const move = { ...slide, done: false, release: () => {} }; slide = null;
  const root = document.documentElement;
  root.dataset.slide = move.way;
  const swapped = new Promise((resolve) => { move.release = resolve; });
  await new Promise((pictured) => {
    const t = document.startViewTransition(() => { pictured(); return swapped; });
    lastMove = t;
    t.ready.catch(() => { /* skipped: the page is in place without the move */ });
    t.finished.catch(() => {}).finally(() => { if (lastMove === t) delete root.dataset.slide; });
  });
  setTimeout(move.release, 1000); // whatever happens to the page, the screen comes back
  return move;
}
let lastMove = null;
/** Aborted at the first scroll, tap or key: from then on nothing moves the page but the person. */
export function untilTouched() {
  const touched = new AbortController();
  for (const how of ['wheel', 'touchstart', 'pointerdown', 'keydown']) addEventListener(how, () => touched.abort(), { signal: touched.signal, passive: true });
  return touched;
}
/**
 * To a place the page was left at. Rows off screen only guess their height, so all are measured first,
 * or it lands rows away; `list` says which row of a long list was at the top, wherever that is by now.
 */
function scrollBack(y, list) {
  const view = $('#view');
  if (y) {
    view?.classList.add('measured');
    requestAnimationFrame(() => requestAnimationFrame(() => view?.classList.remove('measured')));
  }
  window.scrollTo({ top: y });
  const row = y && list?.at !== undefined && state.longList?.row?.(list.at);
  if (row) window.scrollBy(0, row.getBoundingClientRect().top - list.top);
  if (row || y - window.scrollY < 2) return;
  // the foot of the page is still on its way (Activity's year): down to the place as it comes
  const page = routed; const touched = untilTouched();
  const grows = new ResizeObserver(() => {
    if (page === routed && !touched.signal.aborted) window.scrollTo({ top: y });
    if (page !== routed || touched.signal.aborted || y - window.scrollY < 2) grows.disconnect();
  });
  grows.observe(view);
  setTimeout(() => { grows.disconnect(); touched.abort(); }, 3000);
}
/** Put the new page in place, at the scroll it opens at when it slides in. */
function swapPage(view, move) {
  showView(view);
  if (!move || move.done) return;
  move.done = true;
  scrollBack(move.y, history.state?.list);
  if (!move.y) holdTop();
  coversReady(view).then(move.release);
}
/**
 * A page opens at its top. WebKit first puts it as far down as its outline goes, when the page before was
 * scrolled further than that, and now and then does so after the scroll to the top: then it is asked again.
 */
function holdTop() {
  const most = document.documentElement.scrollHeight - innerHeight;
  if (most <= 0) return;
  const page = routed; const touched = untilTouched(); let left = 40; // (frames, not a time: a busy phone draws few)
  const look = () => {
    if (page !== routed || touched.signal.aborted || left-- <= 0) { touched.abort(); return; }
    if (window.scrollY > 0 && Math.abs(window.scrollY - most) < 2) window.scrollTo({ top: 0 }); // (only from there: a page may scroll to a part of itself)
    requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
}
/**
 * A step within a page (a section of Settings) moves as a page does: `change` draws it, slid in ('push') or
 * away ('pop') in the iOS app, and at once anywhere else.
 */
export function slideStep(way, change) {
  sliding(way);
  if (!slide) { change(); return; }
  slide = null;
  const root = document.documentElement;
  root.dataset.slide = way;
  const t = document.startViewTransition(change);
  lastMove = t;
  t.ready.catch(() => { /* skipped: the change is made without the move */ });
  t.finished.catch(() => {}).finally(() => { if (lastMove === t) delete root.dataset.slide; });
}
/** The covers in sight, drawn before the page slides in: a picture waits for the screen to be drawn, which the move holds. */
function coversReady(view) {
  const seen = [...view.querySelectorAll('img[data-fade]')].filter((img) => {
    const r = img.getBoundingClientRect();
    return r.width && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
  });
  const ready = seen.map((img) => { img.loading = 'eager'; return img.decode().then(() => img.classList.add('ok'), () => { /* its placeholder stays */ }); });
  return Promise.race([Promise.all(ready), new Promise((done) => { setTimeout(done, 150); })]);
}

let renderSeq = 0;
let routed = 0; // pages asked for, counted at once
let arrived = 0; // the one that is there: while the next is on its way, the scroll is nobody's place
let drawnOn = new Date().toDateString(), dayWatch; // the day the page is about
/** Render the current URL into a new #view. `focus`: move focus to its heading (links and Back, not the first load). */
export async function route({ focus = false, returning = false } = {}) {
  routed++;
  // a page that stays open past midnight, on a computer that is never put away, turns over too
  drawnOn = new Date().toDateString();
  clearInterval(dayWatch);
  dayWatch = setInterval(() => { if (!document.hidden && dayTurned()) catchUp(); }, 60_000);
  if (state.needLogin) { slide = null; return render(); }
  const move = slide ? await startMove() : null;
  if (state.needLogin) { move?.release(); return render(); } // (signed out while the move began)
  document.body.classList.remove('fab-away');
  // a year in review without its year (typed, or an old bookmark): the latest one
  if (/^\/wrapped\/?$/.test(location.pathname)) {
    await knownYears();
    history.replaceState(history.state, '', `/wrapped/${state.latestYear || new Date().getFullYear()}${location.search}`);
  }
  // Old bookmarks, transfer reviews and direct game corrections stay reachable.
  // Keep bookmarks to the original Checkup pages inside Tidy up.
  if (/^\/tidy(?:\/|$)/.test(current())) {
    history.replaceState({ ...history.state, tab:'/library' }, '', current().replace(/^\/tidy/, '/librarian/checkup') + location.search + location.hash);
  }
  const oldSection = { '/duplicates':'duplicates', '/history':'dates', '/fixes':'fixes' }[current()]
    || (current() === '/librarian' && new URLSearchParams(location.search).has('game') ? 'review' : null);
  if (oldSection) {
    const h = history.state;
    history.replaceState(h?.tab === '/more' ? { ...h, tab:'/library' } : h, '', '/librarian/' + oldSection + location.search + location.hash);
  }
  depth = history.state?.n || 0;
  state.onPop = null;
  // what the page being left listens to outside itself (a listener on the window's width keeps the whole page in memory)
  state.onLeave?.();
  state.onLeave = null;
  const p = current();
  // the iOS app: a page opened with nothing behind it (launch, reload, a widget's link) starts its tab
  if (history.state?.tab === '/librarian') history.replaceState({ ...history.state, tab: '/library' }, ''); // (a page kept from when it was a tab of its own)
  if (window.vestigoApp && !history.state?.tab) history.replaceState({ ...history.state, n: history.state?.n || 0, tab: tabOf(p) }, '');
  if (!$('#app .shell')) {
    $('#app').innerHTML = shell();
    applyBadges();
    paintOffline();
    paintTimer();
  }
  markNav(p);
  markFold();
  // Keep the action under the pointer while a fresh #view is still loading.
  document.body.classList.toggle('review-page', p === '/librarian/review');
  syncShell();
  paintSync($('#app .shell'));
  const view = beginView();
  const kept = returning && window.vestigoApp ? showLeft() : null;
  if (kept && move) { move.done = true; coversReady(kept.view).then(move.release); }
  const seq = ++renderSeq;
  const stale = () => seq !== renderSeq;
  for (const [re, routeName] of ROUTES) {
    const m = re.exec(p);
    if (!m) continue;
    // Secret trophies share the Trophy case's address, but are a page of their own: named, with Back to the case
    const name = routeName === 'milestones' && new URLSearchParams(location.search).get('view') === 'secrets' ? 'secrets' : routeName;
    state.view = name;
    setTitle(name === 'wrapped' ? `${m[1]} in review` : PAGE_TITLES[name]);
    if (kept) appChrome(name, true, kept);
    // a page that answers within 150ms replaces the old one directly: no skeleton flash
    const timer = setTimeout(() => {
      if (stale() || kept) return; // (the page as it was left says more than an outline)
      if (!view.firstElementChild) view.innerHTML = skeleton(name, p);
      swapPage(view, move);
      appChrome(name, true);
    }, 150);
    // The section's tabs come with the page's title. Added once the page had finished loading, they pushed
    // a page already on screen down.
    // (written when they are added: the year in "Year in review" can come in while the page loads)
    const bar = !isPushed(name) && sectionBar(p) !== '';
    const addTabs = (done) => {
      if (!bar || !view.firstElementChild || view.querySelector('.subnav, :scope > .sk')) return;
      const head = tabsUnderTitle() && view.querySelector(':scope > .page-h h1, :scope > .wr > .wr-head h1');
      if (tabsUnderTitle() && !head && !done) return;
      (head || view).insertAdjacentHTML(head ? 'afterend' : 'afterbegin', sectionBar(p));
      applyBadges();
    };
    const drawn = new MutationObserver(() => { if (!stale()) addTabs(); });
    if (bar) drawn.observe(view, { childList: true });
    const load = loadingView = { live: false, saved: false };
    state.missed = false;
    try {
      await pages[name](view, ...m.slice(1), stale);
      if (!stale() && load.live && !load.saved) setOffline(null);
      if (!stale() && p.startsWith('/librarian/')) sectionNav(view, p.slice('/librarian/'.length).split('/')[0]);
      if (!stale()) addTabs(true);
    } catch (e) {
      if (stale() || state.needLogin) { clearTimeout(timer); return; }
      // a game or item that isn't there (deleted, merged, an old link from a widget): the same page as
      // an unknown address, never "Something went wrong" with a Reload that can't help (E-iPhone-4)
      if (e.status === 404 && !e.offline) {
        setTitle('Not found');
        view.innerHTML = notFoundState(name === 'game' ? 'This game isn’t in your library. It may have been deleted or merged into another.' : 'It may have been deleted or merged.');
      } else if (e.proxySignIn) view.innerHTML = proxySignInState();
      else { nameUnopened(name); view.innerHTML = e.offline || (e instanceof TypeError && !navigator.onLine) ? offlineState()
        : `<div class="empty"><div class="em-ic">${icon('info')}</div><h2>Something went wrong</h2><p>${esc(e.message)}</p><button class="btn" data-reload>Reload</button></div>`; }
    } finally {
      if (loadingView === load) loadingView = null;
      drawn.disconnect();
    }
    clearTimeout(timer);
    if (stale()) return;
    toolbarRoom(view);
    swapPage(view, move);
    view.removeAttribute('aria-busy');
    view.day = drawnOn;
    afterRender(view);
    appChrome(name);
    view.restoreRemember?.();
    delete view.restoreRemember;
    arrived = routed;
    keepPlace();
    if (focus) focusPage(view);
    return;
  }
  state.view = null;
  setTitle('Not found');
  view.innerHTML = notFoundState('There’s no page at this address.');
  swapPage(view, move);
  view.removeAttribute('aria-busy');
  if (focus) focusPage(view);
}

/** A game's or a series' page is named by what it loads: one that didn't open says what it is, not the first page's name. */
function nameUnopened(name) {
  const what = { game: 'Game', franchise: 'Series', legend: 'Legend' }[name];
  if (what && document.title === APP) setTitle(what);
}

/** The one "not found" page: an unknown address, and a game or item that isn't there. */
function notFoundState(why) {
  return `<div class="empty" id="not-found"><div class="em-ic">${icon('info')}</div><h1>Not found</h1><p>${esc(why)}</p><a class="btn" href="/" data-link>Go home</a></div>`;
}

// ---------- stacked tables (P15): on a phone a table.stack shows each row as a block, each cell under its column's name ----------
const labelStacks = () => {
  for (const c of document.querySelectorAll('table.stack td:not([data-l])')) {
    let i = 0; let p = c;
    while ((p = p.previousElementSibling)) i += p.colSpan;
    c.dataset.l = c.closest('table').tHead?.rows[0]?.cells[i]?.textContent || '';
  }
};
let stackQueued = false;
if (typeof MutationObserver === 'function') {
  new MutationObserver(() => { if (stackQueued) return; stackQueued = true; requestAnimationFrame(() => { stackQueued = false; labelStacks(); }); })
    .observe(document.documentElement, { childList: true, subtree: true });
}

// ---------- page chrome: sticky offsets, sideways scrollers ----------
// day headers and the bulk bar stick below the toolbar: --toolbar-h follows its height
// (the variable restyles everything on the page, so a page opens with the height it had last time: see toolbarRoom)
const toolbarHeights = new Map(); // by page; a change of width forgets them
window.addEventListener('resize', () => toolbarHeights.clear());
/** Give a page about to be shown the room its toolbar took last time. (Nothing here may ask for a size: the old page is still up.) */
function toolbarRoom(view) {
  const h = view.querySelector(':scope > .toolbar') && toolbarHeights.get(state.view);
  if (h) view.style.setProperty('--toolbar-h', h);
}
const toolbarRO = typeof ResizeObserver === 'function'
  ? new ResizeObserver((es) => es.forEach((e) => {
    // a bar that would hold a quarter of the screen (the largest text on a small phone) scrolls away with the page
    const tall = e.target.offsetHeight > window.innerHeight * 0.25;
    e.target.classList.toggle('tall', tall);
    const view = e.target.closest('.main');
    const h = `${tall ? 0 : e.target.offsetHeight}px`;
    if (!view || view.style.getPropertyValue('--toolbar-h') === h) return;
    if (view.id === 'view') toolbarHeights.set(state.view, h);
    view.style.setProperty('--toolbar-h', h);
  })) : null;
/** .more-r fades the right edge of a chip / segment row while more of it is off to the right. */
const scrollHint = (el) => el.classList.toggle('more-r', el.scrollLeft + el.clientWidth < el.scrollWidth - 2);
/** Centre the chosen chip / segment in its row and mark rows that scroll on. */
export function scrollHints(root) {
  for (const el of root.querySelectorAll('.chips, .seg, .fbtns')) {
    const on = el.querySelector('.on');
    if (on && el.scrollWidth > el.clientWidth) {
      const a = el.getBoundingClientRect();
      const b = on.getBoundingClientRect();
      el.scrollLeft += b.left - a.left - (el.clientWidth - b.width) / 2;
    }
    scrollHint(el);
  }
}
document.addEventListener('scroll', (e) => { if (e.target instanceof Element && e.target.matches('.chips, .seg, .fbtns')) scrollHint(e.target); }, true);
window.addEventListener('resize', () => $$('#view .chips, #view .seg').forEach(scrollHint));

// Sideways rows (Jump back in, library shelves, the trophy case's shelves): with a mouse there is no
// sideways swipe, so a row that runs past its edge gets a back and a forward button (CSS shows them
// only where the pointer is fine and hovers). Each moves the row by most of its width.
const ROW_SEL = '.carousel, .shelf-row, .tc-shelf, .fr-eras';
function rowEnds(...rows) {
  // every row is measured before any is changed: a change between two measurements lays the page out again
  const ends = rows.filter((row) => row.parentElement?.classList.contains('hs-wrap')).map((row) => {
    const over = row.scrollWidth > row.clientWidth + 4;
    return { w: row.parentElement, over, atStart: !over || row.scrollLeft <= 2, atEnd: !over || row.scrollLeft + row.clientWidth >= row.scrollWidth - 2 };
  });
  for (const { w, over, atStart, atEnd } of ends) {
    w.classList.toggle('hs-over', over);
    w.querySelector('.hs-prev').disabled = atStart;
    w.querySelector('.hs-next').disabled = atEnd;
    // the edge under a button fades, so the cut-off tile it sits on reads as "more this way"
    w.classList.toggle('hs-more-l', !atStart); w.classList.toggle('hs-more-r', !atEnd);
  }
}
export function rowArrows(root) {
  const rows = root.querySelectorAll(ROW_SEL);
  for (const row of rows) {
    if (row.parentElement?.classList.contains('hs-wrap')) continue;
    const wrap = document.createElement('div');
    wrap.className = 'hs-wrap';
    row.before(wrap);
    wrap.append(row);
    wrap.insertAdjacentHTML('beforeend', `<button type="button" class="hs-btn hs-prev" aria-label="Scroll back" tabindex="-1">${icon('back')}</button><button type="button" class="hs-btn hs-next" aria-label="Scroll forward" tabindex="-1">${icon('chevR')}</button>`);
  }
  rowEnds(...rows);
}
document.addEventListener('click', (e) => {
  const b = e.target.closest?.('.hs-btn');
  if (!b) return;
  const row = b.parentElement.querySelector(ROW_SEL);
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  row.scrollBy({ left: (b.classList.contains('hs-next') ? 1 : -1) * row.clientWidth * 0.8, behavior: reduce ? 'auto' : 'smooth' });
});
document.addEventListener('scroll', (e) => { if (e.target instanceof Element && e.target.matches(ROW_SEL)) rowEnds(e.target); }, true);
window.addEventListener('resize', () => rowEnds(...document.querySelectorAll(`#view ${ROW_SEL}`)));

function afterRender(view) {
  rowArrows(view);
  toolbarRO?.disconnect();
  const tb = view.querySelector(':scope > .toolbar');
  if (tb && toolbarRO) toolbarRO.observe(tb);
  scrollHints(view);
  a11y(view);
  paintSync(view);
  requestAnimationFrame(() => scrollFocus(view));
}
// a box that scrolls sideways (code on the API page, a wide table; the console output, up and down) can take keyboard focus while it is
// wider than the screen, so the arrow keys scroll it; one that fits is no extra Tab stop
function scrollFocus(root) {
  for (const el of root.querySelectorAll('pre.code, .scroll-x, .console')) {
    const over = el.scrollWidth > el.clientWidth + 1 || (el.matches('.console') && el.scrollHeight > el.clientHeight + 1);
    if (over && !el.hasAttribute('tabindex')) { el.tabIndex = 0; el.dataset.scrollFocus = ''; }
    else if (!over && 'scrollFocus' in el.dataset) { el.removeAttribute('tabindex'); delete el.dataset.scrollFocus; }
  }
}
let scrollFocusT = null;
addEventListener('resize', () => { clearTimeout(scrollFocusT); scrollFocusT = setTimeout(() => { const v = $('#view'); if (v) scrollFocus(v); }, 200); });

/**
 * Focus is never dropped. A button that redraws its own list, or takes its own row away, is gone after
 * it is pressed and the browser puts focus on <body>: a keyboard or screen reader then starts again from
 * the top of the page. It goes to the same control in the redrawn page, else to the row now in its place,
 * else to the heading of the part it was in. Code that moves focus itself comes first: this only acts on <body>.
 */
let held = null;
let keepT = null;
let offSince = 0;
const usable = (el) => !!el?.isConnected && visible(el) && !el.closest('[inert], #app[aria-hidden]');
const HEADINGS = 'h1, h2, h3';
document.addEventListener('focusin', (e) => {
  const el = e.target instanceof Element && e.target.closest('#view, .timer-bar') ? e.target : null;
  if (!el || el.matches('main, h1, h2, h3')) { held = null; return; }
  const trail = [];
  for (let x = el; x.id !== 'view' && x.parentElement; x = x.parentElement) trail.push([x.parentElement, [...x.parentElement.children].indexOf(x)]);
  held = { el, key: focusKey(el), trail, path: location.pathname }; offSince = 0;
});
// (focus let go of on purpose stays let go: a click beside everything, or the page putting a phone's keyboard away)
// (asked once the code that did it is through: Chrome says focusout too for a control about to be taken away)
document.addEventListener('focusout', (e) => {
  if (!e.relatedTarget) queueMicrotask(() => { if (held?.el === e.target && usable(held.el) && !held.el.disabled && document.activeElement !== held.el) held = null; });
});
document.addEventListener('pointerdown', (e) => { if (held && !held.el.contains(e.target)) held = null; }, true);
// Tab into a note: browsers bring only the line being typed on into view, which left the box itself under the tab bar
document.addEventListener('keyup', (e) => { if (e.key === 'Tab' && e.target.matches?.('#view textarea')) e.target.scrollIntoView({ block: 'nearest', behavior: 'instant' }); });
function keepFocus() {
  const at = document.activeElement;
  if (!held || (at && at !== document.body) || $('.overlay:not(.closing)') || location.pathname !== held.path) return;
  const view = $('#view');
  if (!view || view.hidden || view.hasAttribute('aria-busy')) return;
  // a button that is off while it works gets focus back when it is on again; one that stays off (its row is done) is as good as gone
  if (usable(held.el) && !held.el.disabled) { held.el.focus({ preventScroll: true }); return; }
  // (timed from when it went off: a page with a running clock changes every second, and would start the wait again each time)
  if (usable(held.el)) {
    offSince ||= Date.now();
    const left = offSince + 1500 - Date.now();
    if (left > 0) { clearTimeout(keepT); keepT = setTimeout(keepFocus, left); return; }
  }
  const { sel, text } = held.key || {};
  const same = sel && [...view.querySelectorAll(sel)].find((x) => usable(x) && !x.disabled && (text === undefined || x.textContent.trim() === text));
  if (same) { same.focus({ preventScroll: true }); return; }
  // (a button or a link: a text field would bring up a phone's keyboard)
  const trail = held.trail.filter(([x]) => usable(x) && view.contains(x) && x !== view);
  const press = (x) => x.matches('a[href], button:not([disabled])') && usable(x);
  for (const [box, i] of trail) {
    const near = [box.children[i], box.children[i + 1], box.children[i - 1]].flatMap((x) => (x ? [x, ...x.querySelectorAll('a[href], button')] : [])).find(press);
    if (near) { near.focus({ preventScroll: true }); return; }
  }
  let head = null;
  for (let x = trail[0]?.[0]; x && x !== view && !head; x = x.parentElement) head = [...x.querySelectorAll(HEADINGS)].find(usable);
  head ||= view.querySelector('h1') || view;
  if (!head.hasAttribute('tabindex')) head.tabIndex = -1;
  head.focus({ preventScroll: true });
}
const keepSoon = () => { if (held) { clearTimeout(keepT); keepT = setTimeout(keepFocus, 120); } };
new MutationObserver(keepSoon).observe($('#app'), { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled', 'hidden', 'aria-busy'] });

/** Where focus is in the page, as a selector that finds the same control in a re-rendered page. */
function focusKey(el) {
  if (!el || el === document.body || !el.closest('#view')) return null;
  if (el.id) return { sel: `#${CSS.escape(el.id)}` };
  const data = [...el.attributes].filter((a) => a.name.startsWith('data-') || a.name === 'name' || a.name === 'href');
  if (data.length) return { sel: `${el.tagName.toLowerCase()}${data.map((a) => `[${a.name}="${CSS.escape(a.value)}"]`).join('')}` };
  return { sel: el.tagName.toLowerCase(), text: el.textContent.trim() };
}

/** Render the current page again in place: scroll position and keyboard focus stay where they were. */
export function rerender() {
  const y = window.scrollY;
  const list = state.longList?.now();
  if (list) keepPlace(); // (as many of its rows are drawn again as there were)
  const key = focusKey(document.activeElement);
  // Keep what is typed in a search through a save or reversal on this same page.
  // A different page or login must never receive the previous title.
  const at = current();
  const searches = $$('#view :is(input[type=search], #fr-q, #log-q)[id]').filter((f) => f.value).map((f) => [f.id, f.value]);
  const generation = sessionGeneration;
  const pending = route();
  const target = $('#view');
  return pending.then(() => {
    if (generation === sessionGeneration && target && target === $('#view') && current() === at) {
      for (const [id, query] of searches) {
        const field = document.getElementById(id);
        if (!field || field.value) continue;
        field.value = query;
        field.dispatchEvent(new Event('input', {bubbles:true}));
      }
    }
    scrollBack(y, list);
    if (!key || document.activeElement?.closest('.overlay')) return;
    const view = $('#view');
    const same = [...view.querySelectorAll(key.sel)].find((x) => key.text === undefined || x.textContent.trim() === key.text);
    if (same) same.focus({ preventScroll: true }); else focusPage(view);
  });
}

function render() {
  if (state.needLogin) {
    // signed out: nothing of the session keeps running behind the login form
    clearTimeout(pollTimer);
    state.syncing = false;
    state.badges = {};
    for (const gone of sheets.splice(0)) gone.drop();
    $$('.overlay').forEach((o) => o.remove());
    holdPage(false);
    setTitle('Sign in');
    $('#app').innerHTML = `<main class="login"><form class="card stack" id="login-form">
      <h1 class="vh">Sign in to ${BRAND.name}</h1><div class="login-head">${brand({ stacked: true, link: false })}${state.sessionEnded
        ? '<p class="tagline" id="session-ended">Your session ended. Sign in again.</p>' : tagline()}</div>
      <div class="field"><label for="login-password">Password</label><input class="input" id="login-password" type="password" name="password" autocomplete="current-password" aria-describedby="${state.sessionEnded ? 'session-ended ' : ''}login-error" required autofocus>
        <div id="login-error" role="alert"></div></div>
      <button class="btn primary" style="width:100%">Sign in</button></form></main>`;
    linkLabels($('#app'));
    $('#login-password').focus(); // (autofocus works once per page load: not after a session that ended)
    $('#login-password').addEventListener('input', (e) => {
      e.currentTarget.removeAttribute('aria-invalid');
      e.currentTarget.form.querySelector('#login-error').textContent = '';
    });
    $('#login-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const form = e.currentTarget;
      const submit = form.querySelector('button');
      if (submit.disabled) return;
      const error = form.querySelector('#login-error');
      error.textContent = '';
      form.password.removeAttribute('aria-invalid');
      const password = form.password.value;
      submit.disabled = true;
      try {
        await api('/auth/login', { method: 'POST', body: { password } });
      } catch (err) {
        submit.disabled = false;
        if (err.status === 401 && form.password.value !== password) return;
        error.textContent = err.message || 'Couldn’t sign in. Try again.';
        if (err.status === 401) form.password.setAttribute('aria-invalid', 'true');
        form.password.focus();
        return;
      }
      state.needLogin = false;
      try { await boot({ focus: true, afterLogin: true }); }
      catch (err) { submit.disabled = false; fail(err); }
    });
    return;
  }
  route();
}

// ---------- offline ----------
/** Offline since `t` (the time of the cached data shown), or back online (null). */
function setOffline(t) {
  const next = t ? Math.min(state.offline || t, t) : null;
  if (next === state.offline) return;
  state.offline = next;
  paintOffline();
  scheduleReconnect(true);
}
function paintOffline() {
  document.documentElement.classList.toggle('is-offline', !!state.offline);
  const bar = $('#offline-bar');
  if (!bar) return;
  const t = state.offline;
  const when = t && new Date(t).toDateString() !== new Date().toDateString() ? `${fmtDate(t)} ${fmtTime(t)}` : fmtTime(t);
  bar.innerHTML = t ? `${icon('offline')}<span class="grow">Offline · showing data from ${esc(when)}</span><button class="btn sm ghost" data-action="retry">Try again</button>` : '';
}
// The 'online' event fires only when the device's own network returns, never when an unreachable
// server comes back (asleep, restarting, out of reach away from home). While the offline bar shows,
// ask the server now and then (10 s, doubling to a minute; at once when the page is shown again) and
// reload the view as soon as it answers.
let reconnectTimer = 0;
let reconnectDelay = 0;
function scheduleReconnect(reset = false) {
  clearTimeout(reconnectTimer);
  if (reset) reconnectDelay = 0;
  if (!state.offline || state.runtime === 'ios') { reconnectDelay = 0; return; }
  reconnectDelay = Math.min(reconnectDelay ? reconnectDelay * 2 : 10_000, 60_000);
  reconnectTimer = setTimeout(probeServer, reconnectDelay);
}
let probing = false;
async function probeServer() {
  if (!state.offline || probing) return;
  if (document.hidden) { scheduleReconnect(); return; }
  probing = true;
  let back = false;
  try {
    // any answer from the server itself counts (a sign-in request too); the service worker's saved
    // copy carries X-Vestigo-Offline and does not
    const res = await fetch('/api/v1/auth/status', { cache: 'no-store', signal: AbortSignal.timeout(9000) });
    back = !res.headers.get('X-Vestigo-Offline') && !globalThis.vestigoServerAway(res);
  } catch { /* still out of reach */ }
  probing = false;
  if (!state.offline) return;
  if (back) reconnect();
  // a view that can't be reloaded now (typing, Remember) keeps the bar: ask again later
  if (state.offline) scheduleReconnect();
}
// Mobile browsers can suspend timers as soon as the app is backgrounded.
// Confirmed drafts survive app updates. A Maybe can stay undecided for
// months, so only unconfirmed work should hold up an automatic refresh.
function unsavedMemories() {
  const draft=state.memoryDraft;
  return draft?.saving || draft?.writer?.pending || draft?.writer?.error ||
    (draft && !draft.writer && (draft.picks?.size || state.memoryLater?.size));
}
window.addEventListener('beforeunload', e => {
  if (state.noteDrafts?.size || unsavedMemories()) { e.preventDefault(); e.returnValue = true; }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    for (const draft of state.noteDrafts?.values() || []) {
      if (draft.status === 'Saving…') draft.flush();
    }
  }
  if (!document.hidden && state.offline) { scheduleReconnect(true); probeServer(); }
  if (document.hidden) leftAt = Date.now(); else { lookForUpdate(); cameBack(); }
});
// A page left open says what was true when it was drawn: the next morning Today still showed yesterday's
// hours, and Sessions called last night's play "Today". Reading pages only, and never over something open or
// half written. (The iPhone's own library waits for its check: vestigo-device-check.)
const LONG_AWAY = 10 * 60_000;
const DATED = ['dashboard', 'stats', 'sessions', 'you'];
let leftAt = 0;
/** Midnight has passed since the page was drawn. */
const dayTurned = () => drawnOn !== new Date().toDateString();
function cameBack() {
  const left = leftAt;
  leftAt = 0;
  if (left && state.runtime !== 'ios' && (dayTurned() || Date.now() - left >= LONG_AWAY)) catchUp();
}
async function catchUp() {
  if (state.needLogin || state.offline || state.syncing) return;
  const view = $('#view');
  const idle = () => view === $('#view') && !document.hidden
    && safeToRefreshStatus(dayTurned() ? DATED : ['dashboard'])
    && !$$('#view :is(textarea, input:not([type=checkbox], [type=radio], [type=hidden]))').some((f) => f.value !== f.defaultValue);
  if (!idle()) return;
  // a server that doesn't answer yet leaves the page as it is: an old page is better than an error
  const res = await fetch('/api/v1/auth/status', { cache: 'no-store', signal: AbortSignal.timeout(9000) }).catch(() => null);
  if (res?.ok && !res.headers.get('X-Vestigo-Offline') && idle()) rerender();
}
window.addEventListener('online', () => reconnect());
function reconnect() {
  // A local library never needs a reload when Wi-Fi comes back. The
  // device-check event refreshes status after an actual account check.
  if (state.runtime === 'ios' || state.needLogin || !$('#app .shell') || ['remember','history'].includes(state.view)) return;
  // A full render would detach the keyboard and restore the last URL, losing
  // keystrokes (including a clear) still waiting for the search debounce.
  const field = $('#view #lib-q');
  if (field && (field === document.activeElement || field.value.trim() !== (new URLSearchParams(location.search).get('q') || ''))) {
    field.dispatchEvent(new Event('input'));
    return;
  }
  // A phone says "online" each time it moves between Wi-Fi and mobile data. A page that has everything
  // it asked for stays as it is, and one in use is left alone until it is free (the offline bar stays).
  if ((state.offline || state.missed) && !halfDone()) rerender();
}
/**
 * Something a redraw would take away: a sheet, games picked, an import being looked at, words in a form.
 * (A search is carried over, a game's note keeps itself, and a setting is saved on leaving its field.)
 */
function halfDone() {
  if ($('.overlay:not(.closing), #view :is(#lib-bulk:not([hidden]), #s-bulk:not(.hide), #imp-r:not(:empty))')) return true;
  return $$('#view :is(textarea, input):not([type=checkbox], [type=radio], [type=hidden], [type=file], [type=color], [type=search], #fr-q, #log-q, #g-notes)')
    .some((f) => f === document.activeElement || (f.value !== f.defaultValue && !f.matches('[data-str], [data-num]')));
}

// ---------- an update of the server under an open page ----------
// A pinned tab or the iPhone app can stay open for weeks. After an update it went on as the old version, and
// what it loads later is the new one's. So when the server has newer files, the next link opens its page afresh.
let newer = null; // the names of the server's files, once they are not this page's
let lookedAt = Date.now();
/** The files a page is made of, named by their content (none in the iPhone app's own library, or in development). */
const filesOf = (html) => (html.split('</head>')[0].match(/\?v=[\w-]+/g) || []).join('');
async function lookForUpdate() {
  const mine = filesOf(document.head.innerHTML);
  if (!mine || Date.now() - lookedAt < 60_000) return;
  lookedAt = Date.now();
  const res = await fetch('/', { cache: 'no-cache', signal: AbortSignal.timeout?.(9000) }).catch(() => null);
  const files = res?.ok ? filesOf(await res.text().catch(() => '')) : ''; // (none in a proxy's sign-in page)
  if (files) newer = files === mine ? null : files;
}
/** Loads the page at the new address whole, unless that would lose something: a note being saved, an Undo on offer. */
function renewed() {
  lookForUpdate();
  if (!newer || state.noteDrafts?.size || unsavedMemories() || state.savedMemory || $('#toasts .toast-act')) return false;
  // once for each update: something in between that keeps an old copy must not load every page twice
  try {
    if (sessionStorage.getItem('vestigo-files') === newer) return false;
    sessionStorage.setItem('vestigo-files', newer);
  } catch { return false; }
  window.scrollTo(0, 0); // (the browser keeps how far down the page is, also when only its address changed)
  document.body.inert = true; // this page is done: a second tap while the new one loads does nothing
  location.reload();
  return true;
}

// ---------- sync polling ----------
const syncLabel = () => {
  const n = state.syncNames;
  return n.length ? `Syncing ${n.length > 2 ? `${n.slice(0, 2).join(', ')} +${n.length - 2}` : n.join(', ')}…` : 'Syncing…';
};
/** Spinner plus a "Syncing Steam, Xbox…" label and aria-busy; with reduced motion the spinner stands still. */
export function busy(b, on, label = 'Syncing…') {
  b.classList.toggle('loading', on);
  if (on) b.setAttribute('aria-busy', 'true'); else b.removeAttribute('aria-busy');
  const lbl = b.querySelector('.lbl');
  if (lbl) {
    lbl.dataset.idle ??= lbl.textContent;
    lbl.textContent = on ? label : lbl.dataset.idle;
  } else if (b.hasAttribute('aria-label')) { // icon-only (phone top bar)
    b.dataset.idle ??= b.getAttribute('aria-label');
    b.setAttribute('aria-label', on ? label : b.dataset.idle);
    b.title = b.getAttribute('aria-label');
  }
}
/** Every "Sync all" button in `root` shows the sync state (pages call this for buttons they add). */
export function paintSync(root = document) {
  if (!root) return;
  for (const b of root.querySelectorAll('[data-action="sync-all"]')) if (state.syncing || b.classList.contains('loading')) busy(b, state.syncing, syncLabel());
}

let pollTimer = null;
let syncSince = 0;
let pollVersion = 0;
let missedPhonePolls = 0;
// On this iPhone the UI and local engine share a clock. A previous sync,
// a different account, or an unrelated presence check cannot confirm this one.
let phoneChecks = new Map();
let phoneBatch = null;
function expectCheck(id, since) {
  phoneChecks.set(Number(id), Math.max(phoneChecks.get(Number(id)) || 0, since));
}

export function syncStarted(id, since = Date.now(), count) {
  ++pollVersion;
  missedPhonePolls = 0;
  state.syncing = true;
  syncSince ||= since;
  if (state.runtime === 'ios') {
    if (id != null) expectCheck(id, since);
    else phoneBatch = { count, since };
  }
  paintSync();
}

function safeToRefreshStatus(views = ['dashboard', 'accounts']) {
  return views.includes(state.view)
    && !$('.overlay:not(.closing), #s-bulk:not(.hide), #view .phone-sync-help[open], #view .plat-reports[open], #sh-more[aria-expanded="true"]')
    && !document.activeElement?.matches('input, textarea, select, [contenteditable]');
}

// A local check can start and finish while WebKit is suspended. Leave
// open forms, expanded explanations and unrelated pages alone.
document.addEventListener('vestigo-device-check', () => {
  if (state.runtime !== 'ios' || window.vestigoApp?.demo || state.needLogin) return;
  if (state.syncing) { watchSync(); return; }
  if (safeToRefreshStatus(dayTurned() ? [...DATED, 'accounts'] : undefined)) rerender();
});

function paintAccountSync(running) {
  for (const b of $$('#view .acct [data-sync]')) {
    const active = running.some(a => a.id === Number(b.dataset.sync));
    b.disabled = active;
    busy(b, active);
  }
}

export async function watchSync({ refresh = true } = {}) {
  clearTimeout(pollTimer);
  const version = ++pollVersion;
  const current = sessionGuard();
  const accounts = await api('/accounts', { opening: state.runtime === 'ios' }).catch(() => null);
  if (!current() || version !== pollVersion) return accounts || [];
  if (!Array.isArray(accounts)) {
    if (state.syncing && !state.needLogin) {
      if (state.runtime === 'ios' && ++missedPhonePolls >= 3) {
        phoneChecks.clear();
        phoneBatch = null;
        syncSince = 0;
        endSyncProgress();
        toast('Couldn’t check sync progress. Open Accounts to check again.', {
          bad: true, action: { label: 'Accounts', run: () => navigate('/accounts') },
        });
      } else pollTimer = setTimeout(() => watchSync({ refresh }), 5000);
    }
    return [];
  }
  missedPhonePolls = 0;
  const running = accounts.filter((a) => a.syncing);
  if (running.length) {
    syncSince ||= Date.now();
    if (state.runtime === 'ios') {
      for (const a of running) if (!phoneChecks.has(a.id)) expectCheck(a.id, syncSince);
      paintAccountSync(running);
    }
    state.syncing = true;
    state.syncNames = running.map((a) => a.name);
    paintSync();
    pollTimer = setTimeout(() => watchSync({ refresh }), 2000);
  } else if (state.syncing) {
    endSyncProgress();
    await syncDone(accounts, refresh);
  }
  return accounts;
}

function endSyncProgress() {
  state.syncing = false;
  state.syncNames = [];
  $$('[data-action="sync-all"]').forEach((b) => busy(b, false));
  paintAccountSync([]);
}

/**
 * Recognize a short iPhone pass and a quota pause, including existing saved
 * messages. A separate warning in the same result still needs attention.
 */
export function importing(detail) {
  const m = /^(\d+) (?:titles? left in this iPhone import\.|titles deferred to stay within the OpenXBL hourly limit)/.exec(detail || '');
  return m && !detail.includes(';') ? Number(m[1]) : null;
}

export function syncMessage(detail, account) {
  if (!detail) return detail;
  const remaining = importing(detail);
  // (a server of your own: what to look at is its address and whether it is on, not the internet)
  const own = /^(?:Network error talking to |Request to )((?:\d{1,3}(?:\.\d{1,3}){3}|\[[\da-f:]+\]|[\w-]+(?:\.local)?)(?::\d+)?)(?:: | timed out after )/i.exec(detail)?.[1];
  if (own) return `Couldn’t reach ${own}. Check the address, that it is on${state.runtime === 'ios' ? ', and that this device is on the same network' : ', and that this server can reach it'}.`;
  // (the same faults from a service on the internet, in words that say what to do)
  const bad = /^([\w.-]+(?::\d+)?) (?:returned invalid JSON|responded (5\d\d)|responded 40[13] \(check credentials \/ privacy settings\))(?:: (.+))?$/i.exec(detail);
  if (bad) {
    const said = bad[3] && !/^[{[<]/.test(bad[3]) && !/invalid JSON/.test(detail) ? ` It said: ${bad[3]}` : '';
    if (bad[2]) return `${bad[1]} is having trouble (it answered ${bad[2]}). Try again later.${said}`;
    return /invalid JSON/.test(detail) ? `${bad[1]} sent a web page instead of an answer. It may be down for maintenance: try again later.`
      : `${bad[1]} refused to answer. Check the name or sign-in, and that your profile there is public.${said}`;
  }
  if (state.runtime !== 'ios' && remaining == null) return /^(?:Network error talking to |Request to .+ timed out after )/i.test(detail) ? 'Couldn’t reach the service. Check that this server is online, and try again.' : detail;
  if (remaining != null) {
    const left = `${plural(remaining, 'title')} left.`;
    if (!account) return left; // historical result, not a current instruction
    const manual = account.schedule_label === 'Manual only';
    if (detail.includes('left in this iPhone import.')) {
      return left + (manual ? ' Tap Sync now again to continue.' : ' Keep Vestigo open to continue or come back later.');
    }
    return left + (manual ? ' Tap Sync now after the Xbox hourly limit resets.' : ' Import resumes after the Xbox hourly limit resets.');
  }
  if (/^(Network error talking to |Request to .+ timed out after )/i.test(detail)) {
    return 'Couldn’t reach the service. Check your internet connection and try again.';
  }
  return detail.replace(/ - paused until (.+?), then continues automatically$/, '. Try Sync now after $1.');
}

async function syncDone(accounts, refresh) {
  const since = (syncSince || Date.now()) - 3000;
  syncSince = 0;
  const local = state.runtime === 'ios';
  const expected = phoneChecks, batch = phoneBatch;
  let incomplete = false;
  if (batch) {
    const enabled = accounts.filter(a => a.enabled && !a.push && !a.sign_in?.waiting);
    incomplete = enabled.length !== batch.count;
    for (const a of enabled) expectCheck(a.id, batch.since);
  }
  phoneChecks = new Map();
  phoneBatch = null;
  refreshDupeBadge();
  const limit = Math.max(1, accounts.length);
  const current = sessionGuard();
  const response = await api(`/syncs?limit=${limit}`, { opening: local }).catch(() => []);
  if (!current()) return;
  const recent = Array.isArray(response) ? response : [];
  let runs;
  if (local) {
    // Newest first. A sync already in flight when the user tapped the
    // button can start earlier, but it must finish after that tap.
    runs = [];
    for (const [id, from] of expected) {
      const row = recent.find(s => s.account_id === id);
      if (!row || !accounts.some(a => a.id === id) || !Number.isFinite(row.finished_at)
          || row.finished_at < from || !['ok', 'error', 'warning'].includes(row.status)) incomplete = true;
      else runs.push(row);
    }
    if (!expected.size) incomplete = true;
  } else runs = recent.filter(s => s.started_at >= since);
  const inPlace = safeToRefreshStatus();
  const failed = runs.find(s => s.status === 'error');
  // A routine Xbox import can finish in the same group as a warning that needs attention.
  const warnings = runs.filter(s => s.status === 'warning');
  const warning = warnings.find(s => importing(s.error) == null) ?? warnings[0];
  const review = { label: 'Accounts', run: () => navigate('/accounts') };
  if (failed) {
    const a = accounts.find(x => x.id === failed.account_id);
    toast(`${a?.name || failed.account_name || 'Sync'} sync failed${failed.error ? ` — ${syncMessage(failed.error)}` : ''}`, { bad: true, ms: Infinity, action: { ...review, label: 'Fix' } });
  } else if (local && incomplete) {
    toast('Couldn’t confirm the sync. Check the latest result in Accounts.', { bad: true, action: review });
  } else if (local && warning && importing(warning.error) != null) {
    const a = accounts.find(x => x.id === warning.account_id);
    toast(`${a?.name || 'Xbox'} · ${syncMessage(warning.error, a)}`);
  } else if (local && warning) {
    const a = accounts.find(x => x.id === warning.account_id);
    toast(`${a.name} needs attention. ${syncMessage(warning.error) || 'Check the warning in Accounts.'}`, { bad: true, action: review });
  } else if (local && batch && accounts.some(a => a.enabled && a.sign_in?.waiting)) {
    toast('Finished checking the available accounts. Other sign-ins are waiting for iCloud Keychain.', { action: review });
  } else {
    const n = runs.reduce((t, s) => t + (s.sessions_created || 0), 0);
    const min = runs.reduce((t, s) => t + (s.minutes_added || 0), 0);
    const games = runs.reduce((t, s) => t + (s.games_new || 0), 0);
    const show = { label: 'Show', run: () => (state.view === 'dashboard' ? rerender() : navigate('/sessions')) };
    const detail = n ? `${plural(n, 'new session')} (${fmtMin(min)})` : local && games ? plural(games, 'new game') : 'no new play';
    toast(`Sync complete · ${detail}`, n && !inPlace ? { action: show } : {});
  }
  if (refresh && inPlace) rerender();
}

async function syncAll() {
  if (state.syncing) return;
  const since = Date.now();
  try {
    const r = await api('/sync', { method: 'POST' });
    if (!r.started && r.waiting) {
      toast('Waiting for iCloud Keychain. Try Sync now again later or sign in again in Accounts.', { action: { label: 'Accounts', run: () => navigate('/accounts') }, once: true });
      return;
    }
    if (!r.started) {
      // Starting zero checks can mean there is nothing to pull, or that the
      // saved accounts aren't available. Only an empty list calls for setup.
      const accts = await api('/accounts').catch(() => null);
      const list = Array.isArray(accts) ? accts : accts?.items;
      const action = { label: 'Accounts', run: () => navigate('/accounts') };
      if (!Array.isArray(list)) toast('Couldn’t check your accounts. Try again in Accounts.', { action, once: true });
      else if (!list.length) toast('No accounts to sync. Connect one first.', { action: { label: 'Add account', run: () => navigate('/accounts?add=1') }, once: true });
      else if (list.every(a => !a.enabled)) toast('All your accounts are paused', { action, once: true });
      else if (list.every(a => a.push || !a.enabled)) {
        const paused = list.some(a => !a.push);
        toast(paused ? 'Automatic checks are paused. Trackers send their own reports.' : 'Trackers send their own reports. There’s nothing to sync here.', { action, once: true });
      } else toast('No sync started. Check your accounts and try again.', { action, once: true });
      return;
    }
    toast(`Syncing ${plural(r.started, 'account')}…` + (r.waiting ? ` ${plural(r.waiting, 'account')} waiting for iCloud Keychain.` : ''));
    syncStarted(null, since, r.started);
    setTimeout(() => watchSync(), 800);
  } catch (e) {
    // out of reach: say so plainly, not as a red error
    if (e.offline && state.runtime === 'ios') toast('Couldn’t start the sync. Try Sync now again in Accounts.', { bad: true });
    else if (e.offline) toast(window.vestigoApp ? 'Can’t sync right now: your server is out of reach' : 'Can’t sync right now: the server is out of reach');
    else fail(e);
  }
}

/** Sidebar badges, the phone More tab's dot and name, and the counts on the More page. */
export function applyBadges() {
  const b = state.badges || {};
  const show = (n) => (n > 999 ? '999+' : String(n || 0));
  for (const [sel, n] of [['#dupe-badge', b.dupes], ['#err-badge', b.errors], ['#tidy-badge', b.tidy], ['[data-count="dupes"]', b.dupes], ['[data-count="errors"]', b.errors], ['[data-count="tidy"]', b.tidy]]) {
    for (const el of $$(sel)) { el.textContent = show(n); el.classList.toggle('hide', !n); }
  }
  const lib = $('.tabbar [data-nav="/library"]');
  lib?.querySelector('.lr-pip')?.classList.toggle('hide', !b.dupes);
  lib?.setAttribute('aria-label', b.dupes ? 'Library, ' + plural(b.dupes, 'possible duplicate') : 'Library');
  $('.subnav [href="/librarian"]')?.setAttribute('aria-label', b.dupes ? 'Tidy up, ' + plural(b.dupes, 'possible duplicate') : 'Tidy up');
  const more = $('.topbar .top-more');
  if (!more) return;
  const parts = [b.errors && plural(b.errors, 'error')].filter(Boolean);
  const pip = more.querySelector('.pip');
  pip.classList.toggle('hide', !parts.length);
  pip.classList.toggle('bad', !!b.errors);
  if (parts.length) more.setAttribute('aria-label', `Settings and more, ${parts.join(', ')}`); else more.setAttribute('aria-label', 'Settings and more');
}

async function refreshDupeBadge() {
  state.badges ||= {};
  try { state.badges.errors = (await api('/logs?level=error&limit=1')).counts_24h?.error || 0; }
  catch (err) {
    // WebKit can cancel the first read before a departing page becomes hidden.
    // Never start another personal read after a disconnect or lost grant.
    if (state.household && (err.offline || err.status === 401)) return;
  }
  try { const d = await api('/duplicates?summary=true'); state.badges.dupes = d.counts.suggestions + d.counts.double_counted + (d.counts.different_games || 0); } catch { /* ignore */ }
  applyBadges();
}

/**
 * Year in review points at the latest year with play, and all through January at the year just over: a few
 * hours into a new year there is nothing to review yet, and last year's has only now become whole.
 */
export async function refreshYear() {
  try {
    state.playedYears = await api('/stats/years?played=true');
    const now = new Date();
    const over = now.getMonth() === 0 && state.playedYears.includes(now.getFullYear() - 1) ? now.getFullYear() - 1 : null;
    // (a server whose clock is ahead may already be a year on: not here yet)
    const y = over || state.playedYears.find((x) => x <= now.getFullYear()) || state.playedYears[0];
    if (!y || y === state.latestYear) return;
    state.latestYear = y;
    $$('[data-nav="/wrapped"], .subnav a[href^="/wrapped/"]').forEach((a) => a.setAttribute('href', `/wrapped/${y}`));
  } catch { /* ignore */ }
}
/** The same, asked again only while this year may have had its first play since. */
export const knownYears = () => (state.playedYears?.includes(new Date().getFullYear()) && new Date().getMonth() ? null : refreshYear());

// ---------- global events ----------
// a selection tick, as iOS gives one, when a choice changes: a segmented control, a switch, an accent
document.addEventListener('click', (e) => {
  if (window.vestigoApp && e.target.closest?.('.seg button:not(.on):not([disabled]), .swatch')) haptic('selection');
}, true);
// (iOS's own switch brings its own tick)
document.addEventListener('change', (e) => { if (window.vestigoApp && e.target.closest?.('.switch, .chip, select') && !(e.target.switch && document.documentElement.classList.contains('ios-switch'))) haptic('selection'); }, true);
document.addEventListener('click', (e) => {
  // the skip link moves focus without navigating: following #view would fire popstate and rebuild the shell
  if (e.target.closest('a.skip')) { e.preventDefault(); $('#view')?.focus(); return; }
  const a = e.target.closest('a[data-link]');
  if (a && !e.metaKey && !e.ctrlKey && !e.shiftKey && a.target !== '_blank') {
    e.preventDefault();
    const href = a.getAttribute('href');
    // in the iOS app the gear opens More on top of the page you're on, with Back to it (as a settings button does)
    if (window.vestigoApp && a.closest('.top-more')) { if (current() !== '/more') navigate(href); return; }
    if (a.closest('.lr-nav')) {
      if (href === current() && !location.search) { a.closest('details')?.removeAttribute('open'); return; }
      if (href === '/librarian' && history.state?.lrHome) { history.back(); return; }
      navigate(href, { replace:true });
      return;
    }
    const tab = !!a.closest('.tabbar, .top-more');
    // in the iOS app each tab keeps its own pages, as a native tab bar does (Back never crosses tabs)
    if (tab && window.vestigoApp) { switchTab(href); return; }
    // and a section's chips (Charts and Sessions, You's four) swap in place, like a segmented control
    if (window.vestigoApp && a.closest('.subnav')) { haptic('selection'); if (href !== location.pathname + location.search) navigate(href, { replace: true, link: true }); return; }
    if (href === location.pathname + location.search) return;
    // beside the sidebar too a page belongs to its own tab: a window made narrow shows that tab lit, not the one you came from
    if (window.vestigoApp && a.closest('.side')) { keepPlace(); navigate(href, { root: true, link: true }); return; }
    navigate(href, { link: true });
    return;
  }
  const act = e.target.closest('[data-action]');
  if (!act) return;
  if (act.dataset.action === 'sync-all') syncAll();
  if (act.dataset.action === 'palette') palette();
  if (act.dataset.action === 'fold') { haptic('selection'); foldSidebar(); }
  if (act.dataset.action === 'back') goBack();
  if (act.dataset.action === 'add-play') $('#view :is(.fab, #g-log)')?.click();
  if (act.dataset.action === 'retry') {
    rerender();
    // saved pages hide it when a sign-in page in front of the server is what's in the way
    proxyWantsSignIn().then((wants) => { if (wants) location.reload(); });
  }
  if (act.dataset.action === 'logout') {
    if (act.disabled) return;
    const current = sessionGuard();
    const hadFocus = document.activeElement === act;
    act.disabled = true;
    api('/auth/logout', { method: 'POST' }).catch(() => {
      if (!current()) return;
      act.disabled = false;
      const message = 'Couldn’t confirm sign-out. Check your connection, then choose Sign out again.';
      if (!act.isConnected || !act.getClientRects().length) {
        fail(new Error(message));
        return;
      }
      // A fixed toast sits directly over Log out on compact screens. Keep
      // both the warning and the retry target available until sign-out.
      let warning = act.nextElementSibling;
      if (!warning?.classList.contains('logout-warning')) {
        warning = document.createElement('div');
        warning.className = 'logout-warning';
        warning.id = act.closest('.side-foot') ? 'side-logout-warning' : 'page-logout-warning';
        warning.setAttribute('role', 'alert');
        act.after(warning);
        act.setAttribute('aria-describedby', warning.id);
      }
      warning.textContent = message;
      haptic('warning');
      if (hadFocus && document.activeElement === document.body) act.focus({ preventScroll: true });
      warning.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    });
  }
});
// Back: in the iOS app the page goes back to where it was scrolled (kept in the history entry).
// A page that moves within itself (Settings opening a section) answers Back on its own: state.onPop returns true.
// With a sheet open, Back closes the sheet and the page under it stays: the step is taken back.
let staying = 0;
window.addEventListener('popstate', async () => {
  const tapped = backTapped; backTapped = false;
  if (Date.now() - staying < 1000) { staying = 0; return; }
  const steps = depth - (history.state?.n || 0);
  if (steps && sheets.length) { staying = Date.now(); history.go(steps); sheets.at(-1).leave(); return; }
  depth -= steps;
  if (state.onPop?.(tapped)) return;
  if (tapped) sliding('pop', history.state?.y || 0); else slide = null;
  await returnToPage();
});
// A browser puts Back's scroll in place before a page's content is there, and a long one ended up somewhere
// else. So every page notes where it stands once it stands still, and is put back there when it is drawn.
if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
let standing;
const notePlace = () => {
  if (document.body.inert) return; // (on its way out for a newer version: the address is already the next page's)
  if (arrived !== routed || state.needLogin || $('.overlay:not(.closing)')) return;
  try { keepPlace(); } catch { /* Safari takes 100 notes in ten seconds: the next one will do */ }
};
window.addEventListener('scroll', () => { clearTimeout(standing); standing = setTimeout(notePlace, 250); }, { passive: true });
document.addEventListener('visibilitychange', () => { if (document.hidden) notePlace(); }); // (iOS may close the page to free memory)
// iOS draws the bars itself, from what the page's own say (nativebars.js)
if (typeof window.vestigoApp?.bars === 'function') nativeBars(window.vestigoApp, { pagesBelow, backTo });
// and its icons are iOS's own (symbols.js)
if (typeof window.vestigoApp?.symbols === 'function') nativeSymbols(window.vestigoApp);
// Touch and hold a game in the iOS app: iOS's own menu, filled in by the page (pages/gamemenu.js)
if (typeof window.vestigoApp?.gameMenu === 'function') {
  document.documentElement.classList.add('game-menus');
  const menu = () => import('./pages/gamemenu.js');
  window.vestigoApp.gameMenu(async (input) => (await menu()).gameMenu(input), { card: true }); // (card: 'show' also says what its lifted card shows)
  setTimeout(() => menu().catch(() => {}), 2000); // (ready for the first hold, and this page's own also after an update)
}
if (window.vestigoApp) {
  // (a game's swipe actions are the ones its held menu has, done the same way: pages/gamemenu.js)
  swipeRows(haptic, { game: async (id, action) => {
    const { gameMenu } = await import('./pages/gamemenu.js');
    if (await gameMenu({ action: 'show', id })) await gameMenu({ action, id });
  } });
  slideStars(haptic); dragGames();
  if (typeof window.vestigoApp.menu === 'function') holdRows(haptic, async (row) => (await import('./pages/gamemenu.js')).sessionMenu(row));
  returnKeys(); plainTyping(); scrollHidesKeyboard();
}
// iOS's own pull to refresh, where the app has it: it spins until the check has begun
const nativePull = typeof window.vestigoApp?.pullToRefresh === 'function';
if (nativePull) {
  document.documentElement.classList.add('native-refresh');
  window.vestigoApp.pullToRefresh(async () => { if (!state.needLogin && $('#app .shell') && !$('.overlay:not(.closing)')) await syncAll(); });
}
// Pull to refresh in the iOS app: pull a tab's page down past its top (the web view's bounce) and let go to sync every account
if (window.vestigoApp && !nativePull) {
  const PULL = 72;
  let touching = false, armed = false, mark = null;
  const show = () => {
    const d = Math.max(0, -window.scrollY);
    if (!d && !mark) return;
    mark ||= Object.assign(document.body.appendChild(document.createElement('div')), { className: 'ptr', innerHTML: icon('sync') });
    mark.style.opacity = String(Math.min(1, d / PULL));
    mark.style.transform = `translate(-50%, ${Math.min(d, PULL) / 2}px) rotate(${Math.round(d / PULL * 270)}deg)`;
    mark.classList.toggle('armed', d >= PULL);
    if (touching && d >= PULL && !armed) { armed = true; haptic('light'); }
    if (touching && d < PULL - 8 && armed) armed = false; // pulled back up: no sync
  };
  addEventListener('touchstart', () => { touching = true; armed = false; }, { passive: true });
  addEventListener('scroll', () => { if (touching || window.scrollY < 0 || mark?.style.opacity !== '0') show(); }, { passive: true });
  addEventListener('touchend', () => {
    touching = false;
    if (!armed || document.querySelector('.overlay:not(.closing)')) return;
    armed = false;
    haptic('success');
    syncAll();
  }, { passive: true });
}
// The keyboard in the iOS app: a sheet sits on top of it (--kb, its height; --vvh, what's left of the screen),
// and dragging a sheet's content puts it away, as a sheet with .scrollDismissesKeyboard does
if (window.vestigoApp && window.visualViewport) {
  const vv = window.visualViewport;
  const fit = () => {
    const kb = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
    const root = document.documentElement.style;
    root.setProperty('--kb', `${kb > 80 ? kb : 0}px`);
    root.setProperty('--vvh', `${Math.round(vv.height)}px`);
    root.setProperty('--vvt', `${Math.round(vv.offsetTop)}px`);
    document.querySelectorAll('.overlay').forEach((o) => o.classList.toggle('kb-up', kb > 80));
    // the field being typed in stays in view above the keyboard
    const f = document.activeElement;
    if (kb > 80 && f?.closest?.('.modal') && f.matches('input, textarea, select, [contenteditable]')) requestAnimationFrame(() => f.scrollIntoView({ block: 'start' }));
  };
  // the app's web view itself shrinks above the keyboard (SwiftUI's keyboard safe area), so the visual
  // viewport may not change at all: a text field focused in a sheet is taken as the keyboard being up
  document.addEventListener('focusin', (e) => {
    const f = e.target;
    if (!f?.closest?.('.modal') || !f.matches('textarea, input:is(:not([type]), [type=text], [type=search], [type=number], [type=password], [type=url], [type=email], [type=tel])')) return;
    setTimeout(() => { if (document.activeElement === f) f.scrollIntoView({ block: 'start' }); }, 350);
  });
  vv.addEventListener('resize', fit);
  fit();
  vv.addEventListener('scroll', fit);
  let startY = null;
  document.addEventListener('touchstart', (e) => { startY = e.target.closest?.('.modal') ? e.touches[0].clientY : null; }, { passive: true });
  document.addEventListener('touchmove', (e) => {
    if (startY == null || Math.abs(e.touches[0].clientY - startY) < 12) return;
    const f = document.activeElement;
    if (f?.closest?.('.modal') && f.matches('input, textarea, [contenteditable]') && !f.contains(e.target)) { f.blur(); startY = null; }
  }, { passive: true });
}
// as an iOS bar's scroll-edge look: clear over the top of the page, frosted with a hairline once the page scrolls under it
if (window.vestigoApp) {
  let edgeQueued = false;
  const edge = () => { edgeQueued = false; document.querySelector('#app .topbar')?.classList.toggle('under', window.scrollY > 2); };
  window.addEventListener('scroll', () => { if (!edgeQueued) { edgeQueued = true; requestAnimationFrame(edge); } }, { passive: true });
  window.addEventListener('popstate', () => requestAnimationFrame(edge));
}
// the floating + steps aside while the page scrolls down (it sat over buttons and numbers) and comes back on the way up or at the end
// (only for scrolling a person does: a page that scrolls itself to a card, or a focused field, leaves it in place)
{
  let lastY = 0; let handAt = 0;
  const hand = () => { handAt = Date.now(); };
  for (const t of ['touchmove', 'wheel']) window.addEventListener(t, hand, { passive: true });
  window.addEventListener('keydown', (e) => { if (/^(PageDown|PageUp|ArrowDown|ArrowUp|Space| |End|Home)$/.test(e.key)) hand(); });
  window.addEventListener('scroll', () => {
    const y = window.scrollY;
    const end = y + window.innerHeight >= document.documentElement.scrollHeight - 8;
    if (Math.abs(y - lastY) < 6 && !end) return;
    const away = Date.now() - handAt < 600 && y > lastY && y > 80 && !end;
    if (away || !document.body.classList.contains('fab-away') || y < lastY || end) document.body.classList.toggle('fab-away', away);
    lastY = y;
  }, { passive: true });
}

// ---------- command palette and keyboard shortcuts ----------
/** Settings sections with the words their own search knows ("dark", "csv"): the palette finds them by those too. */
const SETTINGS_SECTIONS = () => SETTINGS_INDEX.flatMap(([, rows]) => rows).filter(([id]) => {
  if (id === 'ios-app') return !!window.vestigoApp;
  if (family && id === 'security') return false;
  return state.runtime !== 'ios' || !['security','tokens','household'].includes(id);
});
/** Words people search for that a page's name does not say. */
const PAGE_WORDS = {
  '/system':'errors log diagnostics', '/': 'home dashboard brief week', '/library': 'games collection owned rating rated stars favorite favourite favorites notes review', '/milestones': 'trophy case milestones awards medals',
  '/stats': 'stats charts streak heatmap calendar platforms', '/you': 'profile me', '/accounts': 'steam xbox playstation psn nintendo switch retroachievements romm gamevault lichess chess.com chess guild wars gw2 questarr activitywatch gog epic pc games battle.net blizzard ea ubisoft riot amazon rockstar minecraft gamescrobbler tetrio tetr.io tetris drop gaseous online-go ogs go baduk weiqi tachi kamaitachi bokutachi rhythm itch itch.io indie lishogi shogi destiny bungie muos anbernic handheld zaparoo mister pc epic gog playnite emulator retro connect link sign in remove delete unlink disconnect reconnect sync failed login account',
};
const kbd = (k) => `<kbd>${k}</kbd>`;

async function toggleTheme() {
  const now = document.documentElement.dataset.theme;
  const theme = now === 'light' ? 'dark' : 'light';
  try {
    const r = await api('/settings', { method: 'PUT', body: { theme } });
    state.settings = { ...state.settings, ...r };
    applyTheme(state.settings);
    toast(`Theme: ${theme === 'light' ? 'Light' : 'Dark'}`);
  } catch (e) { fail(e); }
}
function download(href) {
  const a = document.createElement('a');
  a.href = href; a.download = '';
  document.body.append(a); a.click(); a.remove();
}
/** Add a game, wherever it is asked for without its code here yet. */
export async function openAddGame(preset) {
  const wanted = stillWanted();
  try {
    const { addGameModal } = await import('./pages/when.js');
    if (wanted()) await addGameModal(preset);
  } catch (e) { fail(e); }
}
async function openStatusSuggestions() {
  const wanted = stillWanted();
  try {
    const r = await api('/statuses/suggestions');
    const { statusSuggestSheet } = await import('./pages/fix.js');
    if (!wanted()) return;
    if (r.total) statusSuggestSheet(r); else toast('Nothing to suggest right now');
  } catch (e) { fail(e); }
}
const ACTIONS = () => [
  { label: 'Add play', kw: 'log a session record time minutes hours played yesterday manually', icon: 'plus', keys: 'N', run: () => addPlaySheet() },
  { label: 'Start a timer', kw: 'time play stopwatch now playing session record live', icon: 'clock', sub: 'Time a game while you play it', run: () => startTimerSheet() },
  { label: 'Add a game', kw: 'new game manually by hand without play', icon: 'plus', sub: 'Without play: wishlist, backlog', run: () => openAddGame() },
  { label: 'What should I play?', kw: 'recommend a game next suggestion pick', icon: 'compass', keys: 'P', sub: 'A pick for the time you have', run: () => suggestModal() },
  { label: 'Suggest statuses', icon: 'library', sub: 'Playing, finished or waiting: what your platforms say', run: () => openStatusSuggestions() },
  { label: 'Sync all', kw: 'refresh reload update check now accounts new games play', icon: 'sync', run: () => syncAll() },
  { label: 'Customize Today', icon: 'sliders', run: () => layoutModal() },
  { label: 'Connect an account', kw: 'link account sign in', icon: 'plus', run: () => navigate('/accounts?add=1') },
  { label: 'Toggle theme', kw: 'dark light mode colour color night', icon: 'theme', sub: document.documentElement.dataset.theme === 'light' ? 'Switch to dark' : 'Switch to light', run: toggleTheme },
  { label: 'Export JSON', icon: 'download', sub: 'Every game and session', run: () => download('/api/v1/export') },
  { label: 'Keyboard shortcuts', icon: 'keyboard', keys: '?', run: () => shortcutSheet() },
  ...(state.authEnabled ? [{ label: 'Sign out', kw: 'log out logout signout', icon: 'logout', run: () => api('/auth/logout', { method: 'POST' }).catch(() => toast('Couldn’t confirm sign-out. Check your connection, then try again.', { bad: true })) }] : []),
];
const PAGES = () => [
  // (the tabs need no group line under them: "Track" said nothing)
  ...navItems().map((n) => ({ label: n.label, icon: n.icon, href: n.href, sub: n.group === 'Track' ? '' : n.group, kw: PAGE_WORDS[n.path] || '' })),
  ...(state.runtime === 'ios' ? [] : [{ label: 'Release notes', icon: 'book', href: '/system?release-notes', sub: 'System', kw: 'server version updates changelog changes what’s new' }]),
  { label: 'Hide or delete a game', icon: 'library', href: '/library', sub: 'Open the game, then Fix this game', kw: 'remove delete hide get rid erase unwanted wrong games' },
  ...librarianSections.map(([slug,label,ic,kw]) => ({ label, icon:ic, href:'/librarian/' + slug, sub:'Tidy up', kw })),
  { label: 'Tidy up', icon: 'wrench', href: '/librarian', sub: 'Library', kw: 'librarian repair fix clean' },
  { label: 'Series', icon: 'grid', href: '/franchises', sub: 'Library', kw: 'franchises franchise' },
  ...(shows('genres') ? [{ label: 'Developers', icon: 'grid', href: '/legend/developers/all', sub: 'Library', kw: 'studios studio makers' }] : []),
  // the pages inside Activity and You
  ...[['Activity', 'stats', '/stats', 'Activity', 'stats charts'], ['Sessions', 'sessions', '/sessions', 'Activity','play log history recent yesterday edit session time'], ['Insights', 'insights', '/insights', 'You'], ['Trophy case', 'trophy', '/milestones', 'Trophies', 'milestones'], ['Achievements', 'trophy', '/achievements', 'Trophies', 'trophies gamerscore platinum unlocks rarest 100% completion psn xbox steam'],
    ['Legends', 'book', '/legends', 'You', 'series makers consoles eras stories'], ['Year in review', 'trail', `/wrapped/${state.latestYear || new Date().getFullYear()}`, 'You', 'wrapped wrap-up recap replay year share picture friends'],
    ['Month in review', 'trail', '/wrapped/month', 'You', 'wrapped recap replay monthly last month share picture friends calendar']].map(([label, ic, href, sub, kw = '']) => ({ label, icon: ic, href, sub, kw })),
  // a status word opens the library on those games ("backlog", "wishlist", "finished")
  ...Object.entries(STATUSES).filter(([k]) => k !== 'unset').map(([k, v]) => ({ label: `Library: ${v.label}`, icon: 'library', href: `/library?status=${k}`, sub: 'Games with this status', kw: STATUS_WORDS[k] || '' })),
  ...SETTINGS_SECTIONS().map(([id, label, , , kw]) => ({ label: `Settings: ${label}`, icon: 'settings', href: `/settings#${id}`, sub: 'Setup', kw })),
];
const STATUS_WORDS = { wishlist: 'want to play wish', backlog: 'to play pile shame', beaten: 'finished done', completed: 'finished 100% platinum done', playing: 'now current', dropped: 'abandoned gave up quit', paused: 'on hold' };
/** A question or an errand, not a title: "how do I cancel", "delete everything". */
const ASKS = /\?$|^(?:how|why|where|who|help|cancel|delete|remove|change|turn|stop|reset|fix|i (?:want|need|lost|can|forgot|don.?t))\b.*\s/i;
let paletteOpen = null;
/** The open palette, not one still sliding away. */
const livePalette = () => (paletteOpen && !paletteOpen.el.closest('.overlay.closing') ? paletteOpen : null);
/**
 * What a search finds, in groups: { groups: [{ id, title, items }] }. An item: { label, sub, icon | game,
 * href | run, keys }. `scope` (the iPhone app's) narrows it to games, series or pages; nothing typed yet
 * is what you played last and where you can go, after the searches made before.
 */
async function findEverything(q, scope = 'all') {
  const wide = scope === 'all'; const pages = wide || scope === 'pages';
  const { pagesHit, actionsHit } = !pages ? { pagesHit: [], actionsHit: [] } : q ? searchDestinations(q, PAGES(), ACTIONS()) : {
    pagesHit: navItems().slice(0, wide ? 6 : undefined).map((n) => ({ label: n.label, icon: n.icon, href: n.href, sub: n.group === 'Track' ? '' : n.group })),
    actionsHit: ACTIONS().slice(0, wide ? 4 : undefined).filter((a) => !window.vestigoApp || a.keys !== '?'),
  };
  const serverOnly = pages && state.runtime === 'ios' && /^(?:(?:server )?password|api tokens?|pair (?:apple )?tv|apple tv)$/i.test(q);
  if (serverOnly) pagesHit.unshift({ label: 'Server settings', icon: 'info', href: '/settings#help',
    sub: `Passwords and TV pairing are managed on your ${BRAND.name} server. Open Help.` });
  const recent = !q && window.vestigoApp ? recentSearches().map((text) => ({ label: text, icon: 'search', recent: text })) : [];
  const places = [{ id: 'pages', title: 'Pages', items: pagesHit }, { id: 'actions', title: 'Actions', items: actionsHit }];
  const before = recent.length ? [{ id: 'recent', title: 'Recent searches', items: recent }] : [];
  if (scope === 'pages') return { groups: [...before, ...places] };
  const seriesItem = (f) => ({ label: f.name, icon: 'grid', href: `/legend/series/${encodeURIComponent(f.id)}`, sub: `Series · ${plural(f.games, 'game')} of yours${f.minutes ? ` · ${fmtMin(f.minutes, { short: f.minutes >= 600 })}` : ''}` });
  // the series of your games that match by name (Halo, Final Fantasy): their franchise pages
  const series = (limit) => api(`/franchises?${new URLSearchParams({ ...(q ? { q } : {}), limit: String(limit) })}`).then((r) => r.items);
  if (scope === 'series') return { groups: [...before, { id: 'series', title: q ? 'Series' : 'Your series', items: (await series(30)).map(seriesItem) }] };
  try {
    const [r, fr] = await Promise.all([
      api(`/games?${new URLSearchParams({ ...(q ? { q, hidden: 'all', close: 'true' } : { played: 'true' }), limit: wide ? '6' : '40', identify: 'true', sort: q ? 'match' : 'recent' })}`),
      wide && q.length >= 2 ? series(3).catch(() => []) : [],
    ]);
    // a game that is not yours yet: add it (wishlist, backlog, or one you played elsewhere)
    const exact = r.items.some((g) => g.title.toLowerCase() === q.toLowerCase());
    const games = r.items.map((g) => ({ game: g, label: g.title, sub: gameIdentity(g) }));
    if (q && r.total > games.length) games.push({
      label: `See all ${plural(r.total, 'match', 'matches')}`, icon: 'library', sub: 'Open in Library',
      href: '/library?' + new URLSearchParams({ q, hidden: 'all' }),
    });
    const add = q.length >= 2 && !exact && !actionsHit.length && !pagesHit.length ? [{ label: `Add “${q}” as a game`, icon: 'plus', sub: 'Add a game or a different edition', run: () => openAddGame({ title: q }) }] : [];
    if (wide && add.length && ASKS.test(q)) add.unshift({ label: 'Get help', icon: 'mail', href: '/settings#help', sub: 'Questions, problems and contact' });
    const gameGroup = { id: 'games', title: r.close ? 'Close matches' : q ? 'Games' : 'Played games', items: games };
    const rest = [{ id: 'series', title: 'Series', items: fr.map(seriesItem) }, places[0], { ...places[1], items: [...(r.items.length ? [] : add), ...actionsHit, ...(r.items.length ? add : [])] }];
    // a page or an action by its name comes before a title that is only close to what was typed
    return { groups: r.close && (pagesHit.length || actionsHit.length) ? [...before, ...rest, gameGroup] : [...before, gameGroup, ...rest] };
  } catch (e) {
    if (!wide) throw e;
    return { groups: [...before, ...places] };
  }
}
/** What a result does. A search that led somewhere is kept, but not the name of a game you have hidden. */
async function openFound(o, { q = '', play = false } = {}) {
  if (window.vestigoApp && q && !o.game?.hidden) keepSearch(q);
  if (o.game) {
    if (play) {
      const wanted = stillWanted();
      const g = await api(`/games/${o.game.id}`).catch(() => o.game);
      if (wanted()) addPlaySheet(g);
    } else navigate(`/game/${o.game.id}`);
  } else if (o.href) navigate(o.href);
  else o.run?.();
}
// iOS's own search screen, where the app has it (appsearch.js)
const iosSearch = typeof window.vestigoApp?.search === 'function' ? nativeSearch(window.vestigoApp, {
  find: findEverything, run: openFound,
  cover: (g) => (/^https:\/\//.test(g.cover_url || '') ? sized(g.cover_url, 128) : ''),
  look: () => ({ dark: document.documentElement.dataset.theme !== 'light', follows: document.documentElement.hasAttribute('data-theme-auto'), tint: barState()?.tint || '',
    canAdd: !document.documentElement.classList.contains('read-only') }),
}) : null;
let iosSearching = false;
/**
 * Search games, series, pages and actions in one box (a dialog; a full-height sheet on a phone). A
 * combobox over a listbox of groups: arrow keys move the active option, Enter opens it, Shift+Enter
 * on a game logs a session for it. `text`: what to look for from the start.
 */
export function palette(text = '') {
  if (livePalette()) return paletteOpen;
  if (!iosSearch) return pagePalette(text);
  if (iosSearching) return null;
  iosSearching = true;
  const wanted = stillWanted();
  iosSearch(text).then((shown) => { if (!shown && wanted() && !livePalette()) pagePalette(text); }).finally(() => { iosSearching = false; });
  return null;
}
function pagePalette(text) {
  const phone = !!window.vestigoApp;
  let scope = 'all';
  let seq = 0; let timer = null; let active = 0; let opts = []; let pending = Promise.resolve();
  const m = modal({
    title: 'Search',
    cls: 'palette',
    autofocus: true,
    body: `<div class="pal-q"><div class="search grow">${icon('search')}<input class="input" id="pal-q" type="${window.vestigoApp ? 'search' : 'text'}" enterkeyhint="search" autocapitalize="none" autocorrect="off" placeholder="${window.vestigoApp ? 'Games, pages and actions' : 'Search games, series, pages and actions'}" aria-label="Search games, series, pages and actions" autocomplete="off" spellcheck="false" role="combobox" aria-expanded="true" aria-controls="pal-list" aria-autocomplete="list"></div><button class="btn ghost sm" data-close>Cancel</button></div>
      ${phone ? `<div class="seg pal-scope" role="group" aria-label="Search in">${SCOPES.map(([k, l]) => `<button type="button" data-scope="${k}" class="${k === 'all' ? 'on' : ''}" aria-pressed="${k === 'all'}">${l}</button>`).join('')}</div>` : ''}
      <div class="pal-list" id="pal-list" role="listbox" aria-label="Results"></div>
      <div class="pal-foot tiny muted" aria-hidden="true"><span>${kbd(icon('up', 'ic-inline'))}${kbd(icon('down', 'ic-inline'))} move</span><span>${kbd('Enter')} open</span><span>${kbd('Shift')}+${kbd('Enter')} add play</span><span>${kbd('Esc')} close</span></div>
      <div class="vh" aria-live="polite" id="pal-live"></div>`,
    onMount(el, close) {
      el.querySelector('.mh [data-close]')?.remove(); // Cancel sits beside the field
      const input = el.querySelector('#pal-q');
      const list = el.querySelector('#pal-list');
      const option = (o, i) => `<div class="item pal-opt" role="option" id="pal-o-${i}" data-i="${i}" aria-selected="false">${o.game ? cover(o.game) : `<span class="mi">${icon(o.icon, 'ic-16')}</span>`}<span class="grow"><span class="ttl ellipsis">${esc(o.label)}</span>${o.sub ? `<span class="sub">${esc(o.sub)}</span>` : ''}</span>${o.keys ? kbd(o.keys) : ''}</div>`;
      const draw = (groups) => {
        for (const g of groups) if (g.id === 'recent') g.items = [...g.items, { label: 'Clear recent searches', icon: 'x', stays: () => { forgetSearches(); search(); } }];
        opts = groups.flatMap((g) => g.items);
        let i = 0;
        list.innerHTML = groups.filter((g) => g.items.length).map((g) => `<div role="group" aria-labelledby="pal-g-${g.id}"><div class="pal-gh" id="pal-g-${g.id}">${g.title}</div>${g.items.map((o) => option(o, i++)).join('')}</div>`).join('')
          || (phone ? `<div class="empty"><div class="em-ic">${icon('search')}</div><h2>${input.value.trim() ? `No results for “${esc(input.value.trim())}”` : 'Nothing here yet'}</h2><p>${!input.value.trim() ? 'Your games show up here once you have some.' : scope === 'all' ? 'Check the spelling or try another word.' : `Check the spelling, or look in All.`}</p></div>`
            : `<div class="pal-none">No games, series, pages or actions match “${esc(input.value.trim())}”</div>`);
        setActive(0);
        const n = (k) => groups.find((g) => g.id === k)?.items.filter(o => k !== 'games' || o.game).length || 0;
        el.querySelector('#pal-live').textContent = opts.length ? [n('games') && plural(n('games'), 'game'), n('series') && plural(n('series'), 'series', 'series'), n('pages') && plural(n('pages'), 'page'), n('actions') && plural(n('actions'), 'action')].filter(Boolean).join(', ') : 'No results';
      };
      const setActive = (i) => {
        const nodes = [...list.querySelectorAll('[role=option]')];
        active = nodes.length ? (i + nodes.length) % nodes.length : -1;
        nodes.forEach((x, j) => { x.classList.toggle('sel', j === active); x.setAttribute('aria-selected', String(j === active)); });
        if (active >= 0) { input.setAttribute('aria-activedescendant', nodes[active].id); nodes[active].scrollIntoView({ block: 'nearest' }); } else input.removeAttribute('aria-activedescendant');
      };
      const waiting = () => { list.innerHTML = '<div class="pal-none pal-wait" aria-hidden="true">Searching…</div>'; };
      const search = () => {
        const q = input.value.trim();
        const my = ++seq;
        pending = findEverything(q, scope).then(({ groups }) => { if (my === seq && el.isConnected) draw(groups); }, (err) => {
          if (my !== seq || !el.isConnected) return;
          opts = [];
          list.innerHTML = `<div class="pal-none">${err.offline ? 'This search needs a connection.' : 'Couldn’t search just now. Try again.'}</div>`;
          el.querySelector('#pal-live').textContent = list.textContent;
        });
        return pending;
      };
      const run = async (o, shift = false) => {
        if (!o || !el.isConnected || el.closest('.overlay.closing')) return;
        if (o.stays) { o.stays(); return; }
        if (o.recent) { input.value = o.recent; ask(); return; }
        const q = input.value.trim();
        close();
        await openFound(o, { q, play: shift });
      };
      const ask = () => {
        // Retire the old query immediately. Its response and tap targets
        // must not survive while the next search is waiting to start.
        ++seq;
        clearTimeout(timer);
        opts = [];
        list.replaceChildren();
        input.removeAttribute('aria-activedescendant');
        waiting();
        el.querySelector('#pal-live').textContent = 'Searching…';
        pending = new Promise(resolve => { timer = setTimeout(() => resolve(search()), 120); });
      };
      input.addEventListener('input', ask);
      el.querySelector('.pal-scope')?.addEventListener('mousedown', (e) => e.preventDefault()); // (the keyboard stays up)
      el.querySelector('.pal-scope')?.addEventListener('click', (e) => {
        const b = e.target.closest('[data-scope]');
        if (!b || b.dataset.scope === scope) return;
        scope = b.dataset.scope;
        haptic('selection');
        for (const x of b.parentElement.children) { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', String(x === b)); }
        list.scrollTop = 0;
        ask();
      });
      input.addEventListener('keydown', async (e) => {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setActive(active + (e.key === 'ArrowDown' ? 1 : -1)); } else if (e.key === 'Enter') {
          e.preventDefault();
          const shift = e.shiftKey;
          const typed = input.value;
          await pending; // results for what was typed, even when Enter came first
          if (input.value === typed) run(opts[Math.max(0, active)], shift);
        }
      });
      list.addEventListener('mousedown', (e) => e.preventDefault()); // the field keeps focus
      list.addEventListener('click', (e) => { const o = e.target.closest('[role=option]'); if (o) run(opts[Number(o.dataset.i)], e.shiftKey); });
      list.addEventListener('mousemove', (e) => { const o = e.target.closest('[role=option]'); if (o && Number(o.dataset.i) !== active) setActive(Number(o.dataset.i)); });
      input.value = text;
      waiting();
      search();
    },
  });
  paletteOpen = m;
  m.el.querySelector('#pal-q').focus(); // at once: what is typed right after Ctrl+K lands in the field
  const obs = new MutationObserver(() => { if (!m.el.isConnected) { obs.disconnect(); if (paletteOpen === m) paletteOpen = null; } });
  obs.observe(document.body, { childList: true });
  return m;
}

/** The keyboard shortcuts, as a dialog (?). */
function shortcutSheet() {
  const rows = [
    [`${kbd(MOD.trim())} ${kbd('K')}`, 'Search games, pages and actions'], [kbd('/'), 'Search this page (or everything)'], [kbd('N'), 'Add play'], [kbd('P'), 'What should I play?'],
    [`${kbd('G')} ${kbd('H')}`, 'Go to Today'], [`${kbd('G')} ${kbd('L')}`, 'Go to Library'], [`${kbd('G')} ${kbd('S')}`, 'Go to Sessions'], [`${kbd('G')} ${kbd('T')}`, 'Go to Activity'],
    [`${kbd('G')} ${kbd('I')}`, 'Go to Insights'], [`${kbd('G')} ${kbd('A')}`, 'Go to Accounts'], [kbd('?'), 'This list'],
  ];
  // the app's own keys, which are also the iPad's menu bar (QuickActions.swift in the app)
  if (window.vestigoApp?.keys) {
    const cmd = (k) => `${kbd('⌘')} ${kbd(k)}`;
    rows.splice(0, 1, [cmd('F'), 'Search games, pages and actions'], [cmd('N'), 'Add play'], [`${cmd('1')} to ${kbd('5')}`, 'Go to Today, Library, Trophies, Activity or You'],
      [cmd('['), 'Back'], [cmd('R'), 'Sync now'], [cmd(','), 'Settings'], [`${kbd('⌃')} ${cmd('S')}`, 'Show or hide the sidebar']);
  }
  modal({ title: 'Keyboard shortcuts', body: `<table class="tbl keys">${rows.map(([k, d]) => `<tr><td class="nowrap">${k}</td><td>${d}</td></tr>`).join('')}</table><p class="tiny muted" style="margin:10px 0 0">Shortcuts wait while you type in a field or a dialog is open.</p>` });
}

let gAt = 0; // "g" was pressed at this time: the next key picks a page
const GO = { h: '/', l: '/library', s: '/sessions', t: '/stats', i: '/insights', a: '/accounts' };
document.addEventListener('keydown', (e) => {
  if (state.needLogin || !$('#app .shell') || e.isComposing) return;
  const k = e.key;
  if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && k.toLowerCase() === 'k') {
    e.preventDefault();
    if (livePalette()) paletteOpen.close(); else if (!$('.overlay:not(.closing)')) palette();
    return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
  // never while typing, or with a dialog open
  if (e.target.closest?.('input, textarea, select, [contenteditable]:not([contenteditable="false"])') || $('.overlay:not(.closing)')) { gAt = 0; return; }
  if (gAt && Date.now() - gAt < 1500) {
    gAt = 0;
    const to = GO[k.toLowerCase()];
    if (to) { e.preventDefault(); if (current() !== to) navigate(to); }
    return;
  }
  if (k === 'g') gAt = Date.now();
  else if (k === '/') {
    e.preventDefault();
    const s = $('#view input[type=search]');
    if (s && visible(s)) s.focus(); else palette();
  } else if (k === 'n') { e.preventDefault(); addPlaySheet(); } else if (k === 'p') { e.preventDefault(); suggestModal(); } else if (k === '?') { e.preventDefault(); shortcutSheet(); }
});
// install: the browser's prompt is kept for the Install button in Settings
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); state.installPrompt = e; });

// ---------- colour: WCAG contrast from sRGB, mixing in OKLab like CSS color-mix() ----------
const rgbOf = (hex) => {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(hex || '').trim());
  if (!m) return null;
  const h = m[1].length === 3 ? [...m[1]].map((c) => c + c).join('') : m[1];
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
};
const hexOf = (c) => `#${c.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')).join('')}`;
const toLinear = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const toGamma = (v) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
const luminance = (c) => { const [r, g, b] = c.map(toLinear); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
/** WCAG contrast ratio of two sRGB colours given as [r, g, b] in 0..1. */
export function contrastRatio(a, b) {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}
function toOklab(c) {
  const [r, g, b] = c.map(toLinear);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
function fromOklab([L, A, B]) {
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s]
    .map((v) => Math.min(1, Math.max(0, toGamma(v))));
}
const mixOklab = (a, b, w) => { const A = toOklab(a); const B = toOklab(b); return fromOklab(A.map((v, i) => v * w + B[i] * (1 - w))); };
const mixSrgb = (a, b, w) => a.map((v, i) => v * w + b[i] * (1 - w));

export const DEFAULT_ACCENT = BRAND.accent;
/** The accent to show: the old default #7c5cff (white text 4.35:1) is read as the default; any other colour is kept. */
export function accentOf(s) {
  const a = String(s?.accent || DEFAULT_ACCENT).toLowerCase();
  return a === '#7c5cff' || !rgbOf(a) ? DEFAULT_ACCENT : a;
}

/**
 * Paint an accent for the current theme: --accent; the ink on accent fills (data-on-accent: white
 * unless white is below 4.5:1, then dark); --accent-ink, accent-coloured text mixed toward white
 * (light theme: toward the text colour) until it reaches 4.5:1 on every surface and accent tint it
 * sits on, so a custom accent can never make links, badges or the active nav item unreadable; and
 * --accent-mark, the same for chart marks at 3:1 (gold on a white card would be 1.5:1).
 */
export function paintAccent(accent) {
  const root = document.documentElement;
  const a = rgbOf(accent) || rgbOf(DEFAULT_ACCENT);
  root.style.setProperty('--accent', hexOf(a));
  const onAccent = contrastRatio([1, 1, 1], a) >= 4.5 ? 'light' : 'dark';
  root.dataset.onAccent = onAccent;
  const css = getComputedStyle(root);
  const [bg, bg2, panel, panel2, text] = ['--bg', '--bg2', '--panel', '--panel2', '--text'].map((k) => rgbOf(css.getPropertyValue(k)));
  if (!(bg && bg2 && panel && panel2 && text)) {
    root.style.removeProperty('--accent-ink');
    root.style.removeProperty('--accent-mark');
    return { accent: hexOf(a), onAccent, ink: null };
  }
  const light = root.dataset.theme === 'light';
  // plain surfaces, a badge or chip on its accent tint over a card, the active nav item's tint over the sidebar
  const under = [bg, bg2, panel, panel2, mixSrgb(a, panel, 0.18), mixSrgb(a, bg2, 0.16)];
  const toward = light ? text : [1, 1, 1];
  let ink;
  for (let w = window.vestigoApp ? 1 : light ? 0.45 : 0.72; ; w = Math.max(0, w - 0.04)) { // (in the app, as close to the accent itself as still reads: iOS tints words with it)
    ink = mixOklab(a, toward, w);
    if (w === 0 || Math.min(...under.map((u) => contrastRatio(ink, u))) >= 4.6) break;
  }
  root.style.setProperty('--accent-ink', hexOf(ink));
  // chart marks (bars, hatched history, sparklines): the accent itself unless it is below 3:1 on cards and tracks
  let mark;
  for (let w = 1; ; w = Math.max(0, w - 0.05)) {
    mark = mixOklab(a, toward, w);
    if (w === 0 || Math.min(contrastRatio(mark, panel), contrastRatio(mark, bg2)) >= 3) break;
  }
  root.style.setProperty('--accent-mark', hexOf(mark));
  return { accent: hexOf(a), onAccent, ink: hexOf(ink) };
}

/** 'smooth' unless the system asks for reduced motion. */
export const scrollMotion = () => (matchMedia('(prefers-reduced-motion: no-preference)').matches ? 'smooth' : 'auto');

export function applyTheme(s) {
  const root = document.documentElement;
  const theme = s.theme === 'auto' ? (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark') : s.theme;
  root.dataset.theme = theme;
  root.toggleAttribute('data-theme-auto', s.theme === 'auto');
  root.dataset.density = s.ui_density || 'comfortable';
  root.dataset.covers = s.cover_size || 'm';
  root.dataset.coverTitles = s.cover_titles || 'auto';
  root.dataset.hide = (s.hide_info || '').replaceAll(',', ' '); // what is not shown: show.js
  const { accent, onAccent, ink } = paintAccent(accentOf(s));
  document.querySelector('meta[name=theme-color]').content = theme === 'light' ? '#f4f5f9' : theme === 'black' ? '#000000' : '#0b0d12';
  try {
    localStorage.setItem('pt-theme', theme); localStorage.setItem('pt-accent', accent);
    // onAccent and ink ride in pt-ui, so the script in index.html applies them before the first paint
    // (and themeAuto: a phone gone dark since the last visit opens dark, not in the theme kept from then)
    localStorage.setItem('pt-ui', JSON.stringify({ density: root.dataset.density, covers: root.dataset.covers, coverTitles: root.dataset.coverTitles, hide: root.dataset.hide, onAccent, ...(ink ? { ink } : {}), ...(s.theme === 'auto' ? { themeAuto: '' } : {}) }));
  } catch { /* private mode */ }
}

let themeWatch = false;
async function boot({ focus = false, afterLogin = false, link = takeHouseholdLink() } = {}) {
  let st;
  try {
    st = link ? await householdStatus() : await api('/auth/status', { live: afterLogin || householdNeedsLiveStatus() });
    if (typeof st?.authenticated !== 'boolean') throw new Error('Missing sign-in status');
  } catch (error) {
    // Both the worker and iPhone now supply a saved status only for a
    // confirmed offline session. The page shell alone grants no access.
    if (error.status === 401) {
      st = { auth_enabled: true, authenticated: false };
    } else {
      setTitle('Check connection');
      $('#app').innerHTML = '<div class="login"><div class="card stack"><p role="alert">Couldn’t check your sign-in. Check your connection and try again.</p><button class="btn primary" id="retry-sign-in">Try again</button></div></div>';
      const retry = $('#retry-sign-in');
      retry.onclick = () => { retry.disabled = true; boot({ focus: true, afterLogin, link }).catch(fail); };
      if (link && error.proxySignIn) {
        $('#app [role="alert"]').textContent = error.message;
        retry.insertAdjacentHTML('beforebegin', gatewayLink);
      } else if (link?.token) {
        $('#app [role="alert"]').textContent = 'Server unavailable. Reconnect to the server to check this invitation.';
      }
      return;
    }
  }
  if (link?.probe && !st.household) {
    $('#app').innerHTML = '<main class="login"><div class="card stack"><h1>Check the address</h1><p>This server has no household. Check the destination on the original device.</p><a class="btn" href="/">Back to Vestigo</a></div></main>';
    return;
  }
  if (link?.token && !st.household) {
    $('#app').innerHTML = '<main class="login"><div class="card stack"><h1>Invitation unavailable</h1><p>This server cannot accept that invitation. Check the address with the person who invited you.</p><a class="btn" href="/">Back to Vestigo</a></div></main>';
    return;
  }
  state.household = st.household;
  if (st.household) {
    endSession(false);
    if (startHousehold(st,link)) { state.needLogin = true; return; }
  }
  state.authEnabled = st.auth_enabled;
  // 'ios': the iOS app's on-device engine (no password, tokens or metrics there); window.vestigoApp:
  // inside the iOS app, in either mode (its native settings are reached from Settings and More)
  state.runtime = st.runtime || 'server';
  if (!st.authenticated) {
    if (!state.needLogin) showSignIn();
    if (afterLogin) $('#login-error').textContent = 'Your server didn’t save your session. Check that cookies are allowed and try again.';
    return;
  }
  const generation = sessionGeneration;
  const settings = await api('/settings', { opening: true }).catch(() => ({}));
  if (generation !== sessionGeneration || state.needLogin) return;
  state.settings = settings;
  // (settings that didn't come through leave the look of last time, which index.html already put back)
  if (settings.theme) applyTheme(settings);
  // follow the theme when it is 'auto' and the system switches (once, however often you sign in)
  if (!themeWatch) matchMedia('(prefers-color-scheme: light)').addEventListener?.('change', () => { if (state.settings?.theme === 'auto') applyTheme(state.settings); });
  themeWatch = true;
  // start page (only when opening the app at its root)
  const start = { library: '/library', sessions: '/sessions', stats: '/stats' }[state.settings.start_page];
  let started = false;
  try { started = !!sessionStorage.getItem('pt-started'); sessionStorage.setItem('pt-started', '1'); } catch { /* ignore */ }
  if (start && current() === '/' && !started) history.replaceState({}, '', start);
  // before the first import there is nothing to tidy: the sidebar and More leave that group out
  // (Today keeps this up to date after a sync; here it is right on whatever page opens first)
  api('/games?limit=1&hidden=all').then((r) => document.documentElement.classList.toggle('no-data', !r.total)).catch(() => {});
  const { y, list } = history.state || {};
  await route({ focus });
  if (generation !== sessionGeneration || state.needLogin) return;
  if (y) { scrollBack(y, list); keepPlace(); } // loaded again: where it was
  watchSync({ refresh: true });
  refreshDupeBadge();
  refreshYear();
  refreshTimer();
}

// offline support needs a secure context: HTTPS, or localhost / 127.0.0.1
// (not inside the iOS app: it serves the files itself, and a worker would keep an old server's UI)
if ('serviceWorker' in navigator && window.isSecureContext && !window.vestigoApp) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}
boot();
