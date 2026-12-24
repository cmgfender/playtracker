import { ProviderError } from './http.js';
import { baseUrl, addressProblem } from './address.js';
import { exactSession } from '../services/sync/exact.js';
import { consoleKey, PLAYED_ON } from '../services/playedon.js';
import { normalizeTitle } from '../services/titles.js';
import { text } from '../services/achievements.js';

// muOS (muos.dev), the system of many retro handhelds. Its Web Dashboard serves the play tracker as one
// file, /state/tracker.json: each game with its total, and since Andromeda (2606.0) its sessions with a
// start and a length. Older play, and play in some separate emulators, is in the total alone.
const WORTH = 5; // minutes: less than this beside the sessions is launches too short to list
const MIN = 60_000;

const seconds = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : 0);
const clean = (v) => { const s = text(v, 300); return s && (s.replace(/\s*(?:\([^)]*\)|\[[^\]]*\])/g, '').trim() || s); };
const histOf = (e) => { try { return JSON.parse(e?.hist || '{}') || {}; } catch { return {}; } };

// folder names muOS and its users give a console, where they are not a name of it elsewhere
const FOLDERS = { __proto__: null, fc: 'nes', ps: 'ps1', psx: 'ps1', gb: 'gb', gbc: 'gbc', gba: 'gba', md: 'genesis', sfc: 'snes', ms: 'sms', gg: 'gamegear', ngp: 'ngp', ws: 'wonderswan', dc: 'dreamcast', nds: 'nds', n64: 'n64', psp: 'psp', arcade: 'arcade' };
/** The console of a game: the system muOS assigned it, else the folder it is in ("/mnt/mmc/ROMS/GBA/..."). */
export function muosConsole(system, path) {
  const folder = /\/roms\/([^/]+)\//i.exec(String(path ?? ''))?.[1];
  for (const name of [text(system, 100), folder]) {
    const key = name && (FOLDERS[name.toLowerCase()] ?? consoleKey(name));
    if (key) return PLAYED_ON[key] ?? name;
  }
  return text(system, 60) ?? text(folder, 60);
}

export const muos = {
  id: 'muos',
  label: 'muOS',
  group: 'server',
  exact: true, // every session comes with its own start and length
  fields: [
    { key: 'url', label: 'Your handheld’s address', type: 'text', required: true, placeholder: 'http://192.168.1.40', help: 'The address you open its Web Dashboard at. Both need to be on your home network.',
      steps: [
        'On the handheld, connect to Wi-Fi and turn on the Web Dashboard under the web services in its settings.',
        'Open the address it shows in a browser, to check that the dashboard loads.',
        'Type that address here.',
      ] },
  ],
  need: 'A handheld with muOS Andromeda (2606.0) or later',
  minutes: 3,
  about: 'Retro games on a muOS handheld: every session with its real start and length, and the totals from before muOS kept sessions.',
  notes: 'Read over your home network while the handheld is on. Games your RetroAchievements account already reads are left to it.',
  profile: {
    history: {
      update: 'on-exit',
      last_played: 'end',
      complete_library: false,
    },
  },
  capabilities: {
    lifetime: 'the total muOS keeps for each game',
    recent: null,
    last_played: 'the end of the latest session',
    first_played: 'the start of the first session',
    play_count: null,
    per_device: null,
    presence: null,
    history_anchors: null,
    achievements: null,
    rate_limit: 'none (your own handheld)',
    limitations: [
      'Play is read only while the handheld is on, awake and on your network. The next sync catches up.',
      'Time muOS has no session for, such as from an older version, counts without its dates.',
      'Games that RetroAchievements reads here are left to that account.',
    ],
  },

  checkConfig: (config) => {
    const url = addressProblem(config.url);
    return url ? { field: 'url', message: url } : null;
  },

  async fetchLibrary(account, ctx) {
    if (!account.config.url) throw new ProviderError('The address of your muOS handheld is required', { auth: true, field: 'url' });
    // (the address of the dashboard's page, or of the file itself, is the same place)
    const base = baseUrl(account.config.url).replace(/\/(?:index\.html|state(?:\/.*)?)$/i, '');
    const notIt = (status) => new ProviderError(`${base} answered, but not as the Web Dashboard of muOS Andromeda (2606.0) does. Check the address, and update muOS if it is older.`, { status, field: 'url' });
    let list;
    try {
      list = await ctx.http(`${base}/state/tracker.json`, { redirect: 'manual', headers: { Accept: 'application/json' } }, { timeoutMs: 20_000, retries: 1, leftMs: ctx.leftMs });
    } catch (err) {
      if (err.status === 401 || err.status === 403) throw new ProviderError('The Web Dashboard asks for a password, which Vestigo cannot give it. Turn the password off on the handheld.', { status: err.status, field: 'url' });
      if ((err.status >= 300 && err.status < 400) || err.status === 404 || /invalid JSON/.test(err.message)) throw notIt(err.status);
      // (a handheld is off most of the time: what it kept is read when it is back)
      if (!account.id || err.status || err.outOfTime) throw err;
      return { items: [], state: { ...account.state }, warning: 'Your handheld did not answer. It is read when it is on and connected again.', complete: false, info: { titles: 0 } };
    }
    if (!Array.isArray(list)) throw notIt();

    const now = Date.now();
    const from = {}; // { game: the time up to which its total already held its play }, for the games that had no sessions at first
    const items = []; const seen = new Set(); let left = 0;
    for (const g of list) {
      const extId = text(g?.key, 300) ?? text(g?.path, 300);
      const title = clean(g?.name);
      if (!extId || seen.has(extId) || !title || !normalizeTitle(title)) continue;
      seen.add(extId);
      if (ctx.elsewhere?.(title, ['retroachievements'])) { left++; continue; }
      const existing = ctx.getEntry(extId);
      const device = muosConsole(g.system, g.path);
      const item = { extId, title, iconUrl: null, coverUrl: null, meta: { device } };
      const total = seconds(g.total_time);
      const all = (Array.isArray(g.sessions) ? g.sessions : []).map((s) => ({ start: seconds(s?.start) * 1000, ms: seconds(s?.length) * 1000 })).filter((s) => s.start && s.ms);
      const timed = !!histOf(existing).exact_seen;
      if (!all.length && !timed) {
        const minutes = Math.floor(total / 60);
        if (!minutes && !existing) continue;
        // (its last play is given by when it began)
        const last = seconds(g.last_played) * 1000 + seconds(g.last_session) * 1000;
        items.push({ ...item, playtimeMin: minutes, lastPlayedAt: last && last <= now + 10 * MIN ? Math.min(last, now) : null });
        continue;
      }
      if (existing && !timed) from[extId] = account.state?.from?.[extId] ?? existing.last_synced_at ?? 0;
      else if (account.state?.from?.[extId]) from[extId] = account.state.from[extId];
      const sessions = all.map((s) => exactSession({ key: s.start, start: s.start, end: s.start + s.ms, device }, now)).filter((s) => s && s.end > (from[extId] ?? 0));
      const listed = all.reduce((n, s) => n + s.ms, 0);
      const rest = Math.floor((total - listed / 1000) / 60);
      const beforeMin = !existing && rest >= WORTH ? rest : undefined;
      if (!existing && !sessions.length && !beforeMin) continue;
      const sum = sessions.reduce((n, s) => n + s.minutes, 0);
      items.push({ ...item, sessions, beforeMin, playtimeMin: existing ? Math.max(existing.playtime_min, Math.floor(total / 60)) : sum + (beforeMin ?? 0), lastPlayedAt: Math.max(existing?.last_played_at || 0, ...sessions.map((s) => s.end)) || null });
    }
    return { items, state: { ...account.state, from }, complete: true, info: { titles: items.length, ...(left ? { left_to_other_accounts: left } : {}) } };
  },
};
