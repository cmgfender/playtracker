import { ProviderError } from './http.js';
import { otherPlayer } from './serveruser.js';
import { exactSession, sittings } from '../services/sync/exact.js';
import { text } from '../services/achievements.js';

// Chess.com's Published-Data API (api.chess.com/pub). It gives no total time, but it lists every game
// you finished, a month at a time, each with its start and end. Games played one after another are
// one sitting here, written once at its real times. Everything read is public, so no key is needed.
const API = 'https://api.chess.com/pub/player';
const GAME = 'chesscom';
const TITLE = 'Chess.com';
const HEADERS = { Accept: 'application/json', 'User-Agent': 'Vestigo' };
const NAME = /^[a-z0-9][a-z0-9_-]{1,49}$/i;
const MIN = 60_000;
const LONGEST = 6 * 60 * MIN; // (no live game lasts longer: a later end is a wrong clock)
/** Months read in one sync: the rest follow in the next ones. */
const PER_SYNC = 60;
const PER_SYNC_PHONE = 12;
const PER_TEST = 1;
const SETTLED = 3 * 24 * 60 * MIN; // after a month ends, its list can still be this late
/** When "2024/05" is over. */
const endOf = (month) => { const [y, m] = month.split('/').map(Number); return Date.UTC(y, m, 1); };

/** A live game's { start, end }, or null: a daily game is days of waiting, not play. */
export function liveGame(g) {
  if (!g || g.time_class === 'daily') return null;
  const pgn = String(g.pgn ?? '');
  const d = /\[UTCDate "(\d{4})\.(\d\d)\.(\d\d)"\]/.exec(pgn);
  const t = /\[UTCTime "(\d\d):(\d\d):(\d\d)"\]/.exec(pgn);
  const end = Number(g.end_time) * 1000;
  if (!d || !t || !(end > 0)) return null;
  const start = Date.UTC(+d[1], d[2] - 1, +d[3], +t[1], +t[2], +t[3]);
  return end > start && end - start <= LONGEST ? { start, end } : null;
}

export const chesscom = {
  id: 'chesscom',
  identity: ['user_id', 'read_until', 'read_month'],
  label: 'Chess.com',
  group: 'game',
  exact: true, // every session comes with its own start and end
  fields: [
    { key: 'username', label: 'Your Chess.com username', type: 'text', required: true, placeholder: 'yourname', help: 'The name on your profile page. Its link works too. No password or key is needed.' },
  ],
  need: 'Your Chess.com username',
  minutes: 1,
  about: 'Chess on Chess.com: every live game you played, with its real start and end.',
  notes: 'All your live chess on Chess.com as one game, every sitting at its real time. Vestigo is not affiliated with Chess.com.',
  profile: {
    history: {
      update: 'on-exit',
      last_played: 'end',
      single_title: true,
      complete_library: false,
    },
  },
  capabilities: {
    lifetime: 'the sum of your live games',
    recent: null,
    last_played: 'the end of your latest live game',
    first_played: 'the start of your first live game',
    play_count: null,
    per_device: null,
    presence: null,
    history_anchors: null,
    achievements: null,
    rate_limit: 'one request at a time',
    limitations: [
      'Bullet, blitz and rapid count together, as one game. Daily games are left out: they are days of waiting, not play.',
      'Puzzles, lessons, bots and analysis are not in what Chess.com publishes.',
      'Chess.com refreshes its lists every 12 hours or so, so a game can take that long to arrive.',
    ],
  },

  /** The username alone, when the profile link was pasted. */
  cleanConfig: (config) => {
    const name = String(config.username ?? '').trim();
    const m = /chess\.com\/member\/([^/?#\s]+)/i.exec(name);
    return config.username == null ? config : { ...config, username: m?.[1] ?? name.replace(/^@/, '') };
  },
  checkConfig: (config) => (NAME.test(config.username ?? '') ? null : { field: 'username', message: 'That is not a Chess.com username' }),

  async fetchLibrary(account, ctx) {
    const name = String(account.config.username || '').toLowerCase();
    if (!name) throw new ProviderError('A Chess.com username is required', { auth: true, field: 'username' });
    const read = (path) => ctx.http(`${API}/${encodeURIComponent(name)}${path}`, { headers: HEADERS }, { leftMs: ctx.leftMs });
    let me;
    try { me = await read(''); } catch (err) {
      if (err.status === 404) throw new ProviderError(`Chess.com has no player called “${account.config.username}”`, { status: 404, field: 'username' });
      throw err;
    }
    if (!me?.player_id) throw new ProviderError('Chess.com gave an answer Vestigo does not know. Your saved games are unchanged. Try syncing again later.');
    // (a name given to another player starts over: the games read so far were somebody else's place in the list)
    const same = account.state?.user_id === String(me.player_id);
    if (account.state?.user_id && !same && ctx.getEntry(GAME)) throw otherPlayer('Chess.com', 'username');
    const state = { ...account.state, user_id: String(me.player_id), persona: text(String(me.url || '').split('/').pop() || me.username, 50), read_until: same ? account.state.read_until || 0 : 0, read_month: same ? account.state.read_month || '' : '' };

    const list = await read('/games/archives');
    if (!Array.isArray(list?.archives)) throw new ProviderError('Chess.com returned no list of games. Your saved games are unchanged. Try syncing again later.');
    const from = state.read_until ? new Date(state.read_until).toISOString().slice(0, 7).replace('-', '/') : '';
    // (a month can hold daily games alone: it has been read too, or years of them would be read again and again)
    const months = list.archives.map((u) => /\/games\/(\d{4}\/\d\d)$/.exec(String(u))?.[1]).filter((m) => m && m >= from && m > state.read_month).sort();
    let budget = !account.id ? PER_TEST : ctx.onDevice?.() ? PER_SYNC_PHONE : PER_SYNC;
    const fresh = [];
    let left = 0;
    let failed = null;
    // oldest first, and only as far as was read: the place in the list is always whole
    for (const [i, month] of months.entries()) {
      if (budget-- <= 0 || ctx.stopped?.() || (ctx.leftMs?.() ?? Infinity) < 4000) { left = months.length - i; break; }
      let r;
      try { r = await read(`/games/${month}`); } catch (err) {
        if (!i) throw err;
        failed = err; left = months.length - i; break;
      }
      if (!Array.isArray(r?.games)) throw new ProviderError('Chess.com returned an incomplete list of games. Your saved games are unchanged. Try syncing again later.');
      const live = r.games.map(liveGame).filter((g) => g && g.end > state.read_until);
      fresh.push(...live);
      for (const g of live) state.read_until = Math.max(state.read_until, g.end);
      if (endOf(month) + SETTLED < Date.now()) state.read_month = month;
    }
    const warning = left ? `${failed ? `${failed.message}. ` : ''}${left} month${left === 1 ? '' : 's'} of games still to read. They follow in the next syncs.` : null;
    const existing = ctx.getEntry(GAME);
    const sessions = sittings(fresh).map((s) => exactSession({ key: s.start, ...s })).filter(Boolean);
    const info = { titles: existing || sessions.length ? 1 : 0, ...(left ? { deferred: left } : {}) };
    if (!existing && !sessions.length) return { items: [], state, warning, complete: !left, info };
    const last = Math.max(existing?.last_played_at || 0, ...sessions.map((s) => s.end));
    return {
      items: [{ extId: GAME, title: TITLE, playtimeMin: (existing?.playtime_min || 0) + sessions.reduce((n, s) => n + s.minutes, 0), lastPlayedAt: last || null, iconUrl: null, coverUrl: null, sessions }],
      state, warning, complete: !left, info,
    };
  },
};
