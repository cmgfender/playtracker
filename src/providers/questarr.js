import { ProviderError } from './http.js';
import { baseUrl, addressProblem } from './address.js';
import { exactSession } from '../services/sync/exact.js';
import { normalizeTitle } from '../services/titles.js';
import { text } from '../services/achievements.js';

// Questarr (github.com/Doezer/Questarr), a self-hosted game library with a play timer. Its export
// lists every play session with a start and an end. Its API keys cannot read sessions, so a sync
// signs in with your username and password, as its own pages do.

/** Where a session came from, for the ones with real times ("steam", "steam_import" and "playnite_import" are worked out from totals). */
const REAL = new Set(['manual', 'timer', 'playnite']);
const time = (v) => { const t = Date.parse(String(v ?? '')); return Number.isFinite(t) && t > 0 ? t : null; };
const cover = (v) => (/^https:\/\/[^\s"'<>]+$/.test(String(v ?? '')) ? v : null);

export const questarr = {
  id: 'questarr',
  label: 'Questarr',
  group: 'server',
  exact: true, // every session comes with its own start and end
  fields: [
    { key: 'url', label: 'Your Questarr address', type: 'text', required: true, placeholder: 'http://192.168.1.20:5000', help: 'The address you open Questarr at.' },
    { key: 'username', label: 'Questarr username', type: 'text', required: true },
    { key: 'password', label: 'Questarr password', type: 'password', required: true, help: 'Questarr’s API keys cannot read play sessions, so your sign-in is needed.' },
  ],
  need: 'Your own Questarr server and its username and password',
  minutes: 2,
  about: 'Play sessions from your Questarr server: its timer, ones you added, and what Playnite sent it (GOG, Epic and others).',
  notes: 'Every play session with its real start and end. Games another of your accounts already reads are left out, so nothing counts twice.',
  profile: {
    history: {
      update: 'on-exit',
      last_played: 'end',
      complete_library: false, // (a game removed from the server keeps its play here)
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
    rate_limit: 'none (your own server)',
    limitations: [
      'Games that Steam, Xbox, PlayStation, Nintendo, RetroAchievements, RomM, GameVault, Drop or Gaseous reads here are left to that account.',
      'Sessions Questarr works out from a store’s totals are left out: they have no real times.',
      'A session you change or delete in Questarr after a sync stays here as it was read.',
    ],
  },

  checkConfig: (config) => {
    const url = addressProblem(config.url);
    return url ? { field: 'url', message: url } : null;
  },

  async ask(account, ctx, path, opts = {}) {
    const base = baseUrl(account.config.url);
    try {
      // (a redirect is not followed: it would hand the sign-in to another server)
      return await ctx.http(`${base}/api${path}`, { ...opts, headers: { Accept: 'application/json', ...opts.headers }, redirect: 'manual' }, { timeoutMs: 20_000, retries: opts.method === 'POST' ? 0 : 1 });
    } catch (err) {
      if (err.status >= 300 && err.status < 400) throw new ProviderError(`${base} sends visitors to another address. Use that one instead (https instead of http, for example).`, { status: err.status, field: 'url' });
      if (/invalid JSON/.test(err.message)) throw new ProviderError(`${base} answered, but not as Questarr does. Check the address.`, { status: err.status, field: 'url' });
      throw err;
    }
  },

  async fetchLibrary(account, ctx) {
    const cfg = account.config;
    if (!cfg.url || !cfg.username || !cfg.password) throw new ProviderError('A Questarr address, username and password are required', { auth: true });
    let me;
    try {
      me = await this.ask(account, ctx, '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: cfg.username, password: cfg.password }) });
    } catch (err) {
      if (err.status === 401) throw new ProviderError('Questarr did not accept that username and password.', { status: 401, auth: true, field: 'password' });
      if (err.status === 404) throw new ProviderError(`${baseUrl(cfg.url)} is not a Questarr server. Check the address.`, { status: 404, field: 'url' });
      throw err;
    }
    if (!me?.token) throw new ProviderError(`${baseUrl(cfg.url)} answered, but not as Questarr does. Check the address.`, { field: 'url' });
    const auth = { headers: { Authorization: `Bearer ${me.token}` } };
    const library = await this.ask(account, ctx, '/integration/library?includeHidden=true', auth);
    let log;
    try { log = await this.ask(account, ctx, '/stats/play-time/export?format=json&timeZone=UTC', auth); } catch (err) {
      if (err.status === 404) throw new ProviderError('This Questarr server does not keep play sessions. Update Questarr to its latest version.', { status: 404, field: 'url' });
      throw err;
    }
    if (!Array.isArray(library?.games) || !Array.isArray(log?.sessions)) throw new ProviderError('Questarr returned an incomplete list. Your saved games are unchanged. Try syncing again later.');

    const now = Date.now();
    const known = new Map();
    for (const g of library.games) if (g?.id != null && g.title && !known.has(g.title)) known.set(g.title, g);
    const games = new Map();
    let left = 0;
    // (what Vestigo sent there itself, by its start: one you deleted here must not come back)
    const sent = ctx.reported?.('questarr') ?? new Set();
    for (const s of log.sessions) {
      // (a session names its game by title; one whose game was deleted names none)
      const g = known.get(s?.game);
      if (!g || !REAL.has(s.source)) continue;
      const one = exactSession({ key: s.startedAt, start: time(s.startedAt), end: time(s.endedAt) }, now);
      if (!one || sent.has(String(one.start))) continue;
      const extId = String(g.id);
      if (!games.has(extId)) games.set(extId, { extId, title: text(g.title, 300), coverUrl: cover(g.coverUrl), sessions: [] });
      games.get(extId).sessions.push(one);
    }
    const items = [];
    for (const it of games.values()) {
      if (!normalizeTitle(it.title) || ctx.elsewhere?.(it.title)) { left++; continue; }
      const { sessions } = it;
      items.push({ ...it, playtimeMin: sessions.reduce((n, s) => n + s.minutes, 0), lastPlayedAt: Math.max(...sessions.map((s) => s.end)), firstPlayedAt: Math.min(...sessions.map((s) => s.start)) });
    }
    const state = { ...account.state, questarr_user: text(String(me.user?.id ?? ''), 80) || undefined, persona: text(me.user?.username, 80) };
    return { items, state, complete: true, info: { titles: items.length, left_to_other_accounts: left } };
  },
};
