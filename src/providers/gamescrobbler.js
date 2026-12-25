import { ProviderError } from './http.js';
import { newPerson } from './serveruser.js';
import { exactSession } from '../services/sync/exact.js';
import { normalizeTitle } from '../services/titles.js';
import { text } from '../services/achievements.js';

// GameScrobbler (developers.gamescrobbler.com), a play tracker with its own apps and a Playnite
// add-on, so it knows play on Epic, GOG, EA, Ubisoft and Battle.net, which no other account here can
// read. It keeps sessions with real times and a total per game. The part of a total no session
// explains was played before it watched: that comes in as history, once its number has settled.
const API = 'https://api.gamescrobbler.com/v1';
const DAY = 86_400_000;
const LATE = 14 * DAY; // sessions are read again this far back, for ones a device sent late
const LIBRARY_EVERY = 20 * 3_600_000; // (its terms ask apps not to read a whole library over and over)
const MOST_PAGES = 1000;
const WORTH = 5; // minutes: less than this between a total and its sessions is rounding

const time = (v) => { const t = Date.parse(String(v ?? '')); return Number.isFinite(t) ? t : null; };
const cleanToken = (v) => String(v ?? '').trim().replace(/^Bearer\s+/i, '');

const named = (id) => id != null && String(id).length <= 100;

export const gamescrobbler = {
  id: 'gamescrobbler',
  identity: ['gamescrobbler_user'],
  label: 'GameScrobbler',
  group: 'tracker',
  exact: true, // every session comes with its own start and end
  fields: [
    { key: 'token', label: 'Personal token', type: 'password', required: true, placeholder: 'gsp_…',
      help: 'In GameScrobbler: Settings, Developer, Tokens. Choose the profile, library and activity permissions, and the longest expiry.', },
  ],
  need: 'A GameScrobbler account and a personal token',
  minutes: 3,
  about: 'Play on Epic, GOG, EA, Ubisoft, Battle.net and anything else GameScrobbler tracks, such as through its Playnite add-on.',
  notes: 'Data from GameScrobbler. Tokens always expire (after 90 days unless you choose longer), so Vestigo asks for a new one then. Games another of your accounts already reads are left out.',
  profile: {
    history: {
      update: 'on-exit',
      last_played: 'end',
      complete_library: false,
    },
  },
  capabilities: {
    lifetime: 'the total GameScrobbler keeps for each game',
    recent: null,
    last_played: 'the end of the latest session',
    first_played: null,
    play_count: null,
    per_device: null,
    presence: null,
    history_anchors: null,
    achievements: null,
    rate_limit: '120 requests a minute',
    limitations: [
      'Games that Steam, Xbox, PlayStation, Nintendo, RetroAchievements, RomM, GameVault, Drop or Gaseous reads here are left to that account.',
      'Time from before GameScrobbler watched a game has no dates.',
      'Sessions whose times GameScrobbler estimated count in the total, without dates.',
    ],
  },

  checkConfig: (config) => (/^gsp_\S{8,}$/.test(cleanToken(config.token)) ? null : { field: 'token', message: 'A GameScrobbler personal token starts with gsp_' }),

  async fetchLibrary(account, ctx) {
    const token = cleanToken(account.config.token);
    if (!token) throw new ProviderError('A GameScrobbler personal token is required', { auth: true });
    const ask = async (path) => {
      try {
        return await ctx.http(`${API}${path}`, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }, redirect: 'manual' }, { timeoutMs: 20_000, retries: 2, leftMs: ctx.leftMs });
      } catch (err) {
        if (err.status === 401) throw new ProviderError('GameScrobbler turned down the token. It may have expired: create a new one and paste it here.', { status: 401, auth: true, field: 'token' });
        if (err.status === 403) throw new ProviderError('The GameScrobbler token is not allowed to read your play. Create one with the profile, library and activity permissions.', { status: 403, auth: true, field: 'token' });
        throw err;
      }
    };
    const unknown = () => new ProviderError('GameScrobbler gave an answer Vestigo does not know. Your saved games are unchanged.');
    const all = async (path) => {
      const out = []; let cursor = null;
      for (let n = 0; n < MOST_PAGES; n++) {
        const page = await ask(`${path}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
        // (a new account's library is still being put together: it says so instead of a list)
        if (!Array.isArray(page?.items)) { if (!n && page && !page.error && path.startsWith('/me/library')) return null; throw unknown(); }
        out.push(...page.items);
        if (!page.nextCursor) return out;
        if (page.nextCursor === cursor) throw unknown();
        cursor = page.nextCursor;
      }
      throw unknown();
    };

    const now = Date.now();
    const me = await ask('/me');
    const who = text(String(me?.id ?? ''), 80);
    if (!who) throw unknown();
    const other = account.state?.gamescrobbler_user && account.state.gamescrobbler_user !== who;
    const was = other ? {} : account.state || {};
    const state = { ...account.state, gamescrobbler_user: who, persona: text(me.displayName || me.handle, 80) };
    // (another person's token: their play is kept apart from what was here)
    if (other) newPerson(state, account.state.gamescrobbler_user, who);
    const ext = (id) => (state.epoch ? `${state.epoch}-${id}` : id);

    // The library first: whatever it already counts is then in the sessions read after it.
    const due = !(was.library_at > now - LIBRARY_EVERY) || was.library_at > now;
    const library = due ? await all('/me/library?limit=100') : null;
    const preparing = due && !library;
    const from = was.read_from || 0;
    const nextFrom = Math.max(from, now - LATE);
    const log = await all(`/me/sessions?limit=100&from=${encodeURIComponent(new Date(from || Date.UTC(2000, 0, 1)).toISOString())}&to=${encodeURIComponent(new Date(now).toISOString())}`);

    // what each game's sessions come to: those too old to be read again, and those just read
    const settled = { ...was.settled };
    const before = { ...was.before }; // { game: [minutes no session explains, the same as last read] }
    const games = new Map();
    const game = (id, title) => {
      const k = String(id);
      if (!games.has(k)) games.set(k, { extId: k, title: text(title, 300), sessions: [], sum: 0, old: 0, open: false });
      return games.get(k);
    };
    const ids = new Set();
    for (const s of log) {
      const start = time(s?.startedAt);
      if (s?.id == null || !named(s.gameId) || !start || start < from || ids.has(s.id)) continue;
      ids.add(s.id);
      const g = game(s.gameId, s.gameTitle);
      if (s.isActive || !s.endedAt) { g.open = true; continue; }
      if (s.countsTowardTotals === false || s.estimated) continue;
      const seconds = Number(s.durationSeconds);
      const one = exactSession({ key: s.id, start, end: time(s.endedAt), ms: seconds > 0 ? seconds * 1000 : null }, now);
      if (!one) continue;
      const took = seconds > 0 ? Math.min(seconds, (one.end - start) / 1000) : (one.end - start) / 1000;
      g.sum += took;
      if (start < nextFrom) g.old += took;
      g.sessions.push(one);
    }
    for (const t of library || []) {
      if (!named(t?.gameId)) continue;
      const g = game(t.gameId, t.title);
      if (t.title) g.title = text(t.title, 300);
      const total = Number(t.playtimeSeconds);
      if (!Number.isFinite(total) || total < 0) continue;
      g.total = total;
    }

    const items = []; let left = 0;
    for (const g of games.values()) {
      if (!normalizeTitle(g.title)) continue;
      // (nothing is noted for a game left to another account: should that account go, all of it is new here)
      if (ctx.elsewhere?.(g.title)) { left++; delete settled[g.extId]; delete before[g.extId]; continue; }
      const sum = (settled[g.extId] || 0) + g.sum;
      let beforeMin; // (told only when the total was read just now)
      if (g.total != null && !g.open) {
        const rest = Math.floor((g.total - sum) / 60);
        const seen = rest >= WORTH ? rest : 0;
        const [placed = 0, last = null] = before[g.extId] || [];
        // the first reading is all history; later a number counts once two readings agree on it
        const agreed = !was.library_at ? seen : last == null ? 0 : seen > placed ? Math.max(placed, Math.min(seen, last)) : seen;
        before[g.extId] = [agreed, seen];
        beforeMin = agreed;
      }
      if (g.old) settled[g.extId] = Math.round((settled[g.extId] || 0) + g.old);
      const existing = ctx.getEntry(ext(g.extId));
      if (!existing && !g.sessions.length && !beforeMin) continue;
      items.push({
        extId: ext(g.extId), title: g.title, iconUrl: null, coverUrl: null, sessions: g.sessions, beforeMin, countedAt: was.library_at,
        playtimeMin: (before[g.extId]?.[0] || 0) + Math.round(sum / 60),
        lastPlayedAt: Math.max(existing?.last_played_at || 0, ...g.sessions.map((s) => s.end)) || null,
      });
    }
    Object.assign(state, { read_from: nextFrom, settled, before, library_at: library ? now : was.library_at });
    return {
      items, state, complete: true, info: { titles: items.length, left_to_other_accounts: left },
      ...(preparing ? { warning: 'GameScrobbler is still putting your library together. Its totals come with a later sync.' } : {}),
    };
  },
};
