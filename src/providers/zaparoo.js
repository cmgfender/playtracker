import { ProviderError } from './http.js';
import { baseUrl, addressProblem } from './address.js';
import { rommConsole } from './romm.js';
import { exactSession } from '../services/sync/exact.js';
import { normalizeTitle } from '../services/titles.js';
import { text } from '../services/achievements.js';

// Zaparoo Core (github.com/ZaparooProject/zaparoo-core) runs on a MiSTer, a handheld or a PC and keeps
// every launch with its start, end and time played. Its API is JSON-RPC over one address; media.history
// lists the play, newest first, so a sync reads down to the point the last one reached.
const PORT = 7497;
const PAGE = 100; // the most it gives at once
const MAX_PAGES = 500;
const STUCK = 24 * 60 * 60_000; // (one left without an end for longer was cut off, not still being played)

/** The address as typed, with Zaparoo's own port when none was given. */
export function zaparooBase(url) {
  const base = baseUrl(url);
  const u = new URL(base);
  // (an https address goes through a proxy, which has the port)
  if (!u.port && u.protocol === 'http:' && !/^(?:https?:\/\/)?[^/]*:80(?:\/|$)/i.test(String(url).trim())) u.port = String(PORT);
  return `${u.origin}${u.pathname.replace(/\/+$/, '')}`;
}

/** The console of a system id ("SNES", "GBA2P" for two players, "SNESMSU1" for a sound chip), or Zaparoo's name for it. */
const consoleOf = (id, name) => rommConsole(String(id || '').replace(/(?:MSU1?|2P)$/, '').toLowerCase(), name);

const time = (v) => { const t = Date.parse(String(v ?? '')); return Number.isFinite(t) && t > 0 ? t : null; };
/** A file's title without its region and dump tags: "Super Mario World (USA) [!]". */
const clean = (v) => { const s = text(v, 300); return s && (s.replace(/\s*(?:\([^)]*\)|\[[^\]]*\])/g, '').trim() || s); };

export const zaparoo = {
  id: 'zaparoo',
  label: 'Zaparoo',
  group: 'server',
  exact: true, // every session comes with its own start and end
  fields: [
    { key: 'url', label: 'Your device’s address', type: 'text', required: true, placeholder: 'http://192.168.1.30:7497', help: 'The MiSTer, handheld or PC that Zaparoo runs on.',
      steps: [
        'On that device, open Zaparoo’s settings file, config.toml.',
        'Under [service], add allowed_ips = ["192.168.1.20"] with the address of the computer Vestigo runs on.',
        'Restart Zaparoo, then type the device’s address here.',
      ] },
    { key: 'key', label: 'API key', type: 'password', required: false, help: 'Needed on most devices other than a MiSTer. In Zaparoo’s auth.toml, add api_keys = ["a-long-password"] as the first line, restart it, and type the same key here.' },
  ],
  need: 'A device running Zaparoo, and access to its settings file',
  minutes: 5,
  about: 'Games started on a MiSTer, a handheld or a PC that runs Zaparoo: every session with its real start and end.',
  notes: 'Every play session with its real start and end, and the console of each game. Games your RetroAchievements account already reads are left to it.',
  profile: {
    history: {
      update: 'on-exit',
      last_played: 'end',
      complete_library: false,
    },
  },
  capabilities: {
    lifetime: 'the sum of your play sessions',
    recent: null,
    last_played: 'the end of the latest session',
    first_played: 'the start of the first session',
    play_count: null,
    per_device: null,
    presence: null,
    history_anchors: null,
    achievements: null,
    rate_limit: 'none (your own device)',
    limitations: [
      'While the device is off nothing is read. The next sync catches up.',
      'A device with no clock of its own can keep a wrong date until it is online. Play dated before 1995 or in the future is left out.',
      'Play whose times Zaparoo only estimated is left out.',
      'Games that RetroAchievements reads here are left to that account.',
    ],
  },

  checkConfig: (config) => {
    const url = addressProblem(config.url);
    return url ? { field: 'url', message: url } : null;
  },

  async fetchLibrary(account, ctx) {
    const cfg = account.config;
    if (!cfg.url) throw new ProviderError('The address of your Zaparoo device is required', { auth: true, field: 'url' });
    const base = zaparooBase(cfg.url);
    const key = String(cfg.key || '').trim();
    const notIt = (status) => new ProviderError(`${base} answered, but not as Zaparoo does. Check the address.`, { status, field: 'url' });
    const refusedKey = (status) => new ProviderError(key ? 'Zaparoo turned down the API key. Check that it is the one in auth.toml, and that Zaparoo was restarted.' : 'Zaparoo asks for an API key. Add one to its auth.toml and type it here.', { status, auth: true, field: 'key' });
    const page = async (cursor) => {
      let r;
      try {
        r = await ctx.http(`${base}/api/v0.1`, {
          method: 'POST', redirect: 'manual', headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : {}) },
          body: JSON.stringify({ jsonrpc: '2.0', id: 'vestigo', method: 'media.history', params: { limit: PAGE, ...(cursor ? { cursor } : {}) } }),
        }, { timeoutMs: 30_000, leftMs: ctx.leftMs });
      } catch (err) {
        if (err.status === 401) throw refusedKey(401);
        if (err.status === 403) throw new ProviderError('Zaparoo does not let this server in. Add its address to allowed_ips in Zaparoo’s config.toml, then restart Zaparoo.', { status: 403, field: 'url' });
        if ((err.status >= 300 && err.status < 400) || [404, 405, 415].includes(err.status) || /invalid JSON/.test(err.message)) throw notIt(err.status);
        throw err;
      }
      if (r?.jsonrpc !== '2.0') throw notIt();
      if (r.error) {
        // (without a key most devices answer, and refuse the method)
        if (!key && /unauthori[sz]ed|forbidden|not allowed|denied|authenticat|pair/i.test(`${r.error.message ?? ''} ${JSON.stringify(r.error.data ?? '')}`)) throw refusedKey(null);
        if (r.error.code === -32601) throw new ProviderError('This Zaparoo is too old to share its play history. Update it.', { field: 'url' });
        throw new ProviderError('Zaparoo could not list your play. Your saved games are unchanged. Try syncing again later.');
      }
      if (!Array.isArray(r.result?.entries)) throw new ProviderError('Zaparoo gave an answer Vestigo does not know. Your saved games are unchanged.');
      return r.result;
    };

    const now = Date.now();
    const from = account.state?.read_until || 0;
    const games = new Map();
    let latest = from; let open = Infinity;
    for (let cursor = null, n = 0; ; n++) {
      if (n >= MAX_PAGES) throw new ProviderError('Zaparoo kept sending more play than it can hold. Your saved games are unchanged.');
      let r;
      try { r = await page(cursor); } catch (err) {
        // (a device that is off is no fault: what it kept is read when it is back)
        if (!account.id || n || err.status || err.outOfTime || err.field) throw err;
        return { items: [], state: { ...account.state }, warning: 'Your Zaparoo device did not answer. It is read when it is on again.', complete: false, info: { titles: 0 } };
      }
      let news = false;
      for (const e of r.entries) {
        const start = time(e?.startedAt);
        if (!start || start <= from) continue;
        news = true;
        if (!e.endedAt || e.sessionConfidence === 'provisional') { if (now - start < STUCK) open = Math.min(open, start); continue; }
        if (e.sessionConfidence === 'approximate') { if (start <= now) latest = Math.max(latest, start); continue; }
        const title = clean(e.mediaName);
        const system = text(e.systemId, 60) ?? '';
        const device = consoleOf(system, text(e.systemName, 60));
        const one = title && normalizeTitle(title) && exactSession({ key: start, start, end: time(e.endedAt) ?? NaN, ms: Number(e.playTime) * 1000, device }, now);
        if (start <= now) latest = Math.max(latest, start);
        if (!one || !(Number(e.playTime) > 0)) continue;
        const extId = `${system}:${normalizeTitle(title)}`.slice(0, 300);
        if (!games.has(extId)) games.set(extId, { title, device, sessions: [] });
        games.get(extId).sessions.push(one);
      }
      cursor = r.pagination?.hasNextPage ? r.pagination.nextCursor : null;
      if (!cursor || (from && !news)) break;
    }

    const items = []; let left = 0;
    for (const [extId, g] of games) {
      // (one started before a game still being played waits with it, so nothing is passed over)
      const sessions = g.sessions.filter((s) => s.start < open);
      if (!sessions.length) continue;
      if (ctx.elsewhere?.(g.title, ['retroachievements'])) { left++; continue; }
      const existing = ctx.getEntry(extId);
      items.push({
        extId, title: g.title, iconUrl: null, coverUrl: null, sessions, meta: { device: g.device },
        playtimeMin: (existing?.playtime_min || 0) + sessions.reduce((n, s) => n + s.minutes, 0),
        lastPlayedAt: Math.max(existing?.last_played_at || 0, ...sessions.map((s) => s.end)),
      });
    }
    return {
      items, state: { ...account.state, read_until: Math.min(latest, open - 1) }, complete: true,
      info: { titles: items.length, ...(left ? { left_to_other_accounts: left } : {}) },
    };
  },
};
