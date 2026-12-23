import { minutesValue } from '../util.js';
import { ProviderError } from './http.js';
import { baseUrl, addressProblem } from './address.js';
import { newPerson, serverUser } from './serveruser.js';
import { text } from '../services/achievements.js';

// Drop (droposs.org), a self-hosted server for DRM-free games. Its app reports the seconds a game ran,
// and the server keeps one total per game. The library list has every total in one answer.
// (a date before there was such a thing is a clock that was not set)
const time = (v) => { const t = /^\d{4}-\d\d-\d\dT/.test(v) ? Date.parse(v) : NaN; return t > Date.UTC(1995, 0, 1) ? t : null; };
const named = (id) => typeof id === 'string' && /^[\w-]{1,100}$/.test(id);
const cleanToken = (v) => String(v ?? '').trim().replace(/^Bearer\s+/i, '');

export const drop = {
  id: 'drop',
  identity: ['drop_user'],
  label: 'Drop',
  group: 'server',
  fields: [
    { key: 'url', label: 'Your Drop address', type: 'text', required: true, placeholder: 'http://192.168.1.20:3000', help: 'The address you open Drop at.' },
    { key: 'token', label: 'API token', type: 'password', required: true, help: 'In Drop, open your account settings and make an API token that can read your account (read) and your collections (collections:read).' },
  ],
  need: 'Your own Drop server and an API token',
  minutes: 2,
  about: 'DRM-free games started from the Drop app: how long you played each one.',
  notes: 'Time played per game in your Drop library.',
  profile: {
    history: {
      update: 'on-exit',
      lag_min: 1,
      last_played: 'end',
      single_title: true,
      complete_library: false, // (a game taken out of the library keeps its play here)
    },
  },
  capabilities: {
    lifetime: 'GET /api/v1/collection/default: playtime.seconds',
    recent: null,
    last_played: 'when the total last changed',
    first_played: null,
    play_count: null,
    per_device: null,
    presence: null,
    history_anchors: null,
    achievements: null,
    rate_limit: 'none (your own server)',
    limitations: [
      'Only play started from the Drop app.',
      'Only games in your Drop library: one you played and then took out is not in the list.',
    ],
  },

  checkConfig: (config) => {
    const url = addressProblem(config.url);
    return url ? { field: 'url', message: url } : null;
  },

  async fetchLibrary(account, ctx) {
    const token = cleanToken(account.config.token);
    if (!account.config.url || !token) throw new ProviderError('A Drop address and an API token are required', { auth: true });
    const base = baseUrl(account.config.url);
    const wrong = (status) => new ProviderError(`${base} answered, but not as Drop does. Check the address.`, { status, field: 'url' });
    const refused = (status) => new ProviderError('Drop turned down the token. Make one that can read your account and your collections (read, collections:read), and paste it here.', { status, auth: true, field: 'token' });
    const ask = async (path) => {
      try {
        return await ctx.http(`${base}/api/v1${path}`, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }, redirect: 'manual' }, { timeoutMs: 30_000, leftMs: ctx.leftMs });
      } catch (err) {
        if (err.status === 401 || err.status === 403) throw refused(err.status);
        if (err.status >= 300 && err.status < 400) throw new ProviderError(`${base} sends visitors to another address. Use that one instead (https instead of http, for example).`, { status: err.status, field: 'url' });
        if (err.status === 404 || /invalid JSON/.test(err.message)) throw wrong(err.status);
        throw err;
      }
    };
    const me = await ask('/user');
    if (me === null) throw refused(403); // (Drop answers a token it does not know with nothing)
    if (!named(me?.id)) throw wrong();
    const library = await ask('/collection/default');
    if (!Array.isArray(library?.entries)) throw new ProviderError('Drop returned no library. Your saved games are unchanged. Try syncing again later.');
    const games = library.entries.map((e) => e?.game).filter((g) => named(g?.id));
    if (games.length && !games.some((g) => Array.isArray(g.playtime))) throw new ProviderError('This Drop server does not share play time. Update Drop to its latest version.', { field: 'url' });

    const state = { ...account.state };
    const { who, fresh } = serverUser(state.drop_user, me.id, null);
    if (fresh) newPerson(state, state.drop_user, who);
    Object.assign(state, { drop_user: who, persona: text(me.displayName || me.username, 80) });
    const items = [];
    for (const g of games) {
      const extId = state.epoch ? `${state.epoch}-${g.id}` : g.id;
      const p = g.playtime?.[0];
      const minutes = p ? minutesValue(Number.isFinite(p.seconds) ? Math.floor(p.seconds / 60) : NaN) : 0;
      if (!Number.isFinite(minutes) || (!minutes && !ctx.getEntry(extId))) continue; // (in the library, never played)
      items.push({ extId, title: text(g.mName, 300) ?? 'Untitled game', playtimeMin: minutes, lastPlayedAt: time(p?.updatedAt), iconUrl: null, coverUrl: null, meta: {} });
    }
    return { items, state, complete: true, info: { titles: items.length } };
  },
};
