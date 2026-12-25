import { minutesValue } from '../util.js';
import { ProviderError } from './http.js';
import { baseUrl, addressProblem } from './address.js';
import { newPerson, serverUser } from './serveruser.js';
import { text } from '../services/achievements.js';

// GameVault (gamevau.lt), a self-hosted server for DRM-free PC games. Its app adds a minute to a
// game's total for every minute it runs, and the server keeps the total and when it last changed.
const PAGE = 500;
const MAX_PAGES = 400;

const time = (v) => { const t = Date.parse(String(v ?? '')); return Number.isFinite(t) && t > 0 ? t : null; };
const cover = (v) => (/^https:\/\/[^\s"'<>]+$/.test(String(v ?? '')) ? String(v) : null);

export const gamevault = {
  id: 'gamevault',
  identity: ['gamevault_user'],
  label: 'GameVault',
  group: 'server',
  fields: [
    { key: 'url', label: 'Your GameVault address', type: 'text', required: true, placeholder: 'http://192.168.1.20:8080', help: 'The server address the GameVault app uses.' },
    { key: 'username', label: 'GameVault username', type: 'text', required: true, placeholder: 'yourname' },
    { key: 'password', label: 'GameVault password', type: 'password', required: true, help: 'Vestigo signs in for each check and signs out again. It only reads.' },
  ],
  need: 'Your own GameVault server and your sign-in there',
  minutes: 1,
  about: 'DRM-free PC games started from the GameVault app: how long you played each one and when you last played it.',
  notes: 'Time played and last played per game, and covers.',
  profile: {
    history: {
      update: 'periodic', // (the app reports each minute while a game runs)
      lag_min: 1,
      last_played: 'end',
      single_title: true,
      complete_library: false, // (a game removed from the server keeps its play here)
    },
  },
  capabilities: {
    lifetime: 'GET /api/progresses: minutes_played',
    recent: null,
    last_played: 'last_played_at',
    first_played: null,
    play_count: null,
    per_device: null,
    presence: null,
    history_anchors: null,
    achievements: null,
    rate_limit: 'none (your own server)',
    limitations: [
      'Only play started from the GameVault app.',
      'GameVault does not say what is running now, so sessions are timed from your syncs. Checking more often gives closer times.',
      'An account that signs in only through another service (single sign-on) has no password to use here.',
    ],
  },

  checkConfig: (config) => {
    const url = addressProblem(config.url);
    return url ? { field: 'url', message: url } : null;
  },

  async ask(account, ctx, path, { headers = {}, ...opts } = {}, how = {}) {
    const base = baseUrl(account.config.url);
    try {
      return await ctx.http(`${base}/api${path}`, { ...opts, headers: { Accept: 'application/json', ...headers }, redirect: 'manual' }, { timeoutMs: 20_000, ...how });
    } catch (err) {
      if (err.status >= 300 && err.status < 400) throw new ProviderError(`${base} sends visitors to another address. Use that one instead (https instead of http, for example).`, { status: err.status, field: 'url' });
      if (/invalid JSON/.test(err.message)) throw new ProviderError(`${base} answered, but not as GameVault does. Check the address.`, { status: err.status, field: 'url' });
      throw err;
    }
  },

  async signIn(account, ctx) {
    const { username, password } = account.config;
    let r;
    try {
      r = await this.ask(account, ctx, '/auth/basic/login', { headers: { Authorization: `Basic ${Buffer.from(`${username}:${password}`, 'utf8').toString('base64')}` } }, { retries: 1 });
    } catch (err) {
      if (err.status === 401 || err.status === 403) throw new ProviderError('GameVault turned down the username or password. Check both and try again.', { status: err.status, auth: true, field: 'password' });
      if (err.status === 406) throw new ProviderError('Your GameVault user is not activated yet. Ask the person who runs the server to activate it.', { status: 406, auth: true, field: 'username' });
      if (err.status === 404) throw new ProviderError('GameVault’s sign-in was not found at this address. Check it, and that the server allows signing in with a password.', { status: 404, field: 'url' });
      throw err;
    }
    if (typeof r?.access_token !== 'string') throw new ProviderError(`${baseUrl(account.config.url)} answered, but not as GameVault does. Check the address.`, { field: 'url' });
    return r;
  },

  async fetchLibrary(account, ctx) {
    const cfg = account.config;
    if (!cfg.url || !cfg.username || !cfg.password) throw new ProviderError('A GameVault address, username and password are required', { auth: true });
    const state = { ...account.state };
    const tokens = await this.signIn(account, ctx);
    const auth = { headers: { Authorization: `Bearer ${tokens.access_token}` } };
    try {
      const me = await this.ask(account, ctx, '/users/me', auth);
      if (!Number.isSafeInteger(me?.id)) throw new ProviderError('GameVault did not say who is signed in. Try again later.');
      // a server set up again starts its ids over: its game 12 is not the old game 12
      const { who, fresh } = serverUser(state.gamevault_user, me.id, time(me.created_at));
      if (fresh) newPerson(state, state.gamevault_user, who);
      Object.assign(state, { gamevault_user: who, persona: text(me.username, 80) });

      const rows = new Map();
      for (let page = 1; ; page++) {
        if (page > MAX_PAGES) throw new ProviderError('GameVault kept sending more games than it can hold. Your saved games are unchanged.');
        const q = new URLSearchParams({ page: String(page), limit: String(PAGE), sortBy: 'id:ASC', 'filter.user.id': `$eq:${me.id}` });
        const r = await this.ask(account, ctx, `/progresses?${q}`, auth);
        if (!Array.isArray(r?.data)) throw new ProviderError('GameVault returned no list of play. Your saved games are unchanged. Try syncing again later.');
        const before = rows.size;
        for (const p of r.data) if (Number.isSafeInteger(p?.id) && (p.user?.id ?? me.id) === me.id) rows.set(p.id, p);
        if (r.data.length < PAGE || rows.size === before) break;
      }

      const items = [];
      for (const p of rows.values()) {
        const g = p.game;
        if (!Number.isSafeInteger(g?.id)) continue; // (its game was removed from the server)
        const extId = state.epoch ? `${state.epoch}-${g.id}` : String(g.id);
        const minutes = minutesValue(p.minutes_played);
        if (!Number.isFinite(minutes) || (!minutes && !ctx.getEntry(extId))) continue; // (marked, never played)
        const meta = g.user_metadata?.title ? g.user_metadata : g.metadata;
        items.push({
          extId, title: text(meta?.title, 300) ?? text(g.title, 300) ?? `Game ${g.id}`, playtimeMin: minutes, lastPlayedAt: time(p.last_played_at),
          coverUrl: cover(g.user_metadata?.cover?.source_url) ?? cover(g.metadata?.cover?.source_url), meta: {},
        });
      }
      return { items, state, complete: true, info: { titles: items.length } };
    } finally {
      // (each sign-in is a session on the server: this one ends here, whatever happened)
      if (tokens.refresh_token) {
        try { await this.ask(account, ctx, '/auth/revoke', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refresh_token: tokens.refresh_token }) }, { retries: 0, timeoutMs: 5000 }); } catch { /* it ends by itself in 30 days */ }
      }
    }
  },
};
