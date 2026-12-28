import { minutesValue } from '../util.js';
import { ProviderError } from './http.js';
import { baseUrl, addressProblem } from './address.js';
import { newPerson, serverUser } from './serveruser.js';
import { text } from '../services/achievements.js';

// Gaseous (github.com/gaseous-project/gaseous-server), a self-hosted library of retro games played in
// the browser. While a game runs its page adds a minute to that sitting every minute. The server gives
// the total per game and when the latest sitting began, one game at a time.
const PAGE = 500;
const MAX_PAGES = 40;
const AT_ONCE = 4;

/** Its times are UTC, and most of them do not say so. */
const time = (v) => { const s = String(v ?? ''); const t = /^\d{4}-\d\d-\d\dT/.test(s) ? Date.parse(/(Z|[+-]\d\d:\d\d)$/.test(s) ? s : `${s}Z`) : NaN; return t > Date.UTC(1995, 0, 1) ? t : null; };
const search = (platform) => JSON.stringify({ Name: '', MinPlayTime: 1, Platform: platform ? [platform] : [], Genre: [], Theme: [], GameMode: [], PlayerPerspective: [], Sorting: { SortBy: 'NameThe', SortAscending: true } });
const JSON_BODY = { 'Content-Type': 'application/json' };

export const gaseous = {
  id: 'gaseous',
  identity: ['gaseous_user'],
  label: 'Gaseous',
  group: 'server',
  fields: [
    { key: 'url', label: 'Your Gaseous address', type: 'text', required: true, placeholder: 'http://192.168.1.20:5198', help: 'The address you open Gaseous at.' },
    { key: 'username', label: 'Gaseous username or email', type: 'text', required: true, placeholder: 'you@example.com' },
    { key: 'password', label: 'Gaseous password', type: 'password', required: true, help: 'Vestigo signs in for each check and only reads.' },
  ],
  need: 'Your own Gaseous server and your sign-in there',
  minutes: 1,
  about: 'Retro games played in the browser on your Gaseous server: how long you played each one and when you last started it.',
  notes: 'Time played and last played per game.',
  profile: {
    history: {
      update: 'periodic', // (the page reports each minute while a game runs)
      lag_min: 1,
      last_played: 'start',
      single_title: true,
      complete_library: false, // (a game removed from the server keeps its play here)
    },
  },
  capabilities: {
    lifetime: 'GET /api/v1.1/Statistics/Games/{id}: sessionLength',
    recent: null,
    last_played: 'sessionStart: when the latest sitting began',
    first_played: null,
    play_count: null,
    per_device: null,
    presence: null,
    history_anchors: null,
    achievements: null,
    rate_limit: 'none (your own server; 20 sign-ins in 5 minutes)',
    limitations: [
      'Only games Gaseous has matched to its game database: it gives no time for the others.',
      'If you change which game a file is matched to in Gaseous, it shows up here as another game.',
      'A user with two-step sign-in, or one that signs in only through another service, cannot be used here.',
    ],
  },

  checkConfig: (config) => {
    const url = addressProblem(config.url);
    return url ? { field: 'url', message: url } : null;
  },

  async ask(account, ctx, path, { headers = {}, ...opts } = {}, how = {}) {
    const base = baseUrl(account.config.url);
    try {
      // (a redirect is not followed: it would hand the sign-in to another server)
      return await ctx.http(`${base}/api${path}`, { ...opts, headers: { Accept: 'application/json', ...headers }, redirect: 'manual' }, { timeoutMs: 30_000, leftMs: ctx.leftMs, ...how });
    } catch (err) {
      if (err.status >= 300 && err.status < 400) throw new ProviderError(`${base} sends visitors to another address. Use that one instead (https instead of http, for example).`, { status: err.status, field: 'url' });
      if (err.status === 404 || /invalid JSON/.test(err.message)) throw new ProviderError(`${base} answered, but not as Gaseous does. Check the address, and that Gaseous is version 2 or later.`, { status: err.status, field: 'url' });
      throw err;
    }
  },

  /** Signs in and returns the cookie every other call needs. */
  async signIn(account, ctx) {
    const { username, password } = account.config;
    const base = baseUrl(account.config.url);
    const refused = (message, status, field = 'password') => new ProviderError(message, { status, auth: true, field });
    // (the cookie is in the headers, so the answer is read here; never tried twice: wrong tries lock the user out)
    const res = await this.ask(account, ctx, '/v1.0/Account/Login', { method: 'POST', headers: JSON_BODY, body: JSON.stringify({ Email: String(username).trim(), Password: password, RememberMe: false }), raw: true }, { retries: 0 });
    const said = await res.text().then((s) => { try { return JSON.parse(s); } catch { return null; } }, () => null);
    if (res.status >= 300 && res.status < 400) throw new ProviderError(`${base} sends visitors to another address. Use that one instead (https instead of http, for example).`, { status: res.status, field: 'url' });
    if (res.status === 401 || res.status === 403) throw refused('Gaseous turned down the username or password. Check both and try again. After several wrong tries it locks the user for a while.', res.status);
    if (res.status === 404) throw new ProviderError(`Gaseous’s sign-in was not found at ${base}. Check the address, and that the server allows signing in with a password.`, { status: 404, field: 'url' });
    if (res.status === 429) throw new ProviderError('Gaseous is refusing more sign-ins for a few minutes. Vestigo tries again later.', { status: 429 });
    if (res.status >= 500) throw new ProviderError('Gaseous had a problem of its own. Your saved games are unchanged. Try syncing again later.', { status: res.status });
    if (said?.requiresTwoFactor) throw refused('This Gaseous user has two-step sign-in, which Vestigo cannot answer.', 401, 'username');
    const cookie = /(?:^|[\s,;])(Gaseous\.Identity=[^;,\s]+)/.exec(res.headers.get('set-cookie') || '')?.[1];
    if (!said?.success || !cookie) throw new ProviderError(`${base} answered, but not as Gaseous does. Check the address, and that Gaseous is version 2 or later.`, { status: res.status, field: 'url' });
    return cookie;
  },

  async fetchLibrary(account, ctx) {
    const cfg = account.config;
    if (!cfg.url || !cfg.username || !cfg.password) throw new ProviderError('A Gaseous address, username and password are required', { auth: true });
    const cookie = { Cookie: await this.signIn(account, ctx) };
    const incomplete = () => new ProviderError('Gaseous returned an incomplete list. Your saved games are unchanged. Try syncing again later.');
    const me = await this.ask(account, ctx, '/v1.0/Account/Profile/Basic', { headers: cookie });
    if (typeof me?.userId !== 'string' || !me.userId) throw incomplete();
    const filters = await this.ask(account, ctx, '/v1.1/Filter/Platforms', { headers: cookie });
    const consoles = Array.isArray(filters) ? filters : filters?.platforms;
    if (!Array.isArray(consoles)) throw incomplete();

    // A game kept for two consoles is one row in its list, with the play time of only one of them, so a
    // list of played games can miss it. Asked one console at a time, every game shows its own time.
    const played = new Map();
    for (const c of consoles) {
      const id = c?.id ?? c?.Id;
      if (!Number.isSafeInteger(Number(id)) || id == null) continue;
      for (let page = 1; ; page++) {
        if (page > MAX_PAGES) throw incomplete();
        const r = await this.ask(account, ctx, `/v1.1/Games?pageNumber=${page}&pageSize=${PAGE}&returnSummary=false`, { method: 'POST', headers: { ...cookie, ...JSON_BODY }, body: search(String(id)) });
        if (!Array.isArray(r?.games)) throw incomplete();
        for (const g of r.games) {
          // (one without an id is not matched to a game, and the server gives no time for it)
          if (!Number.isSafeInteger(g?.id) || !Number.isSafeInteger(g.metadataMapId)) continue;
          const key = `${text(g.metadataSource, 20) || 'game'}-${g.id}`;
          if (!played.has(key)) played.set(key, g);
        }
        if (r.games.length < PAGE) break;
      }
    }

    const state = { ...account.state };
    const { who, fresh } = serverUser(state.gaseous_user, me.userId, null);
    if (fresh) newPerson(state, state.gaseous_user, who);
    Object.assign(state, { gaseous_user: who, persona: text(me.userName, 80) });
    const items = [];
    const games = [...played];
    // games the server could give no time for, each with the sync its play counts from (null: the first)
    const waiting = fresh ? {} : account.state?.unread || {};
    const unread = {}; let answered = 0; let refusal = null;
    for (let i = 0; i < games.length; i += AT_ONCE) {
      const some = games.slice(i, i + AT_ONCE);
      const totals = await Promise.all(some.map(([, g]) => this.ask(account, ctx, `/v1.1/Statistics/Games/${g.metadataMapId}`, { headers: cookie })
        .catch((err) => { if (!(err.status === 404 || err.status >= 500)) throw err; refusal = err; return err; })));
      some.forEach(([key, g], n) => {
        const extId = state.epoch ? `${state.epoch}-${key}` : key;
        const existing = ctx.getEntry(extId);
        const failed = totals[n] instanceof Error;
        if (!failed) answered++;
        // (sessionEnd there is the start of the latest sitting plus the whole total: not a time anything ended)
        const minutes = failed ? null : minutesValue(totals[n]?.sessionLength ?? NaN);
        const base = { extId, title: text(g.name, 300) ?? 'Untitled game', iconUrl: null, coverUrl: null, meta: {} };
        // (one known already stays as it was, and its play counts from when it was last read)
        if (failed && !existing) unread[extId] = extId in waiting ? waiting[extId] : account.last_sync_at ?? null;
        if (!Number.isFinite(minutes) || !minutes) return;
        const since = existing ? undefined : waiting[extId];
        items.push({ ...base, playtimeMin: minutes, lastPlayedAt: time(totals[n].sessionStart), backfill: since === null, ...(since != null ? { windowFrom: since } : {}) });
      });
    }
    if (refusal && !answered) throw refusal; // (the server has a problem, not one game)
    state.unread = unread;
    const missed = games.length - answered;
    const warning = missed ? `Gaseous could not say how long you played ${missed} of ${games.length} games. The others are up to date, and these are asked again at the next sync.` : null;
    return { items, state, warning, complete: !missed, info: { titles: items.length } };
  },
};
