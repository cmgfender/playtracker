import { ProviderError } from './http.js';
import { otherPlayer } from './serveruser.js';
import { exactSession, sittings } from '../services/sync/exact.js';
import { text } from '../services/achievements.js';

// Online-Go.com (OGS), through its public REST API (online-go.com/api/v1). It gives no total time, but
// it lists every game you finished with its start and end. Games played one after another are one
// sitting here, written once at its real times. Everything read is public, so no key is needed.
const API = 'https://online-go.com/api/v1/players';
const GAME = 'onlinego';
const TITLE = 'Online-Go';
const HEADERS = { Accept: 'application/json', 'User-Agent': 'Vestigo' };
const PAGE = 50; // the most it gives at once
const LONGEST = 12 * 60 * 60_000; // (no live game lasts longer: one that does was left standing)
/** Pages read in one sync: the rest follow in the next ones. */
const PER_SYNC = 40;
const PER_SYNC_PHONE = 10;
const PER_TEST = 1;

const time = (v) => { const t = Date.parse(String(v ?? '')); return Number.isFinite(t) ? t : null; };
/** live, blitz, rapid or correspondence, worked out as the site itself does. */
function speedOf(g) {
  try { const s = JSON.parse(g.time_control_parameters || 'null')?.speed; if (s) return s; } catch { /* the time for a move says it */ }
  const each = Number(g.time_per_move);
  return each > 0 && each < 3600 ? 'live' : 'correspondence';
}
/** A live game's { start, end }, or null: a correspondence game is days of waiting, and an SGF file was not played here. */
export function liveGame(g) {
  if (!g || (g.source && g.source !== 'play') || speedOf(g) === 'correspondence') return null;
  const start = time(g.started); const end = time(g.ended);
  return start && end && end > start && end - start <= LONGEST ? { start, end } : null;
}

export const onlinego = {
  id: 'onlinego',
  label: 'Online-Go',
  identity: ['user_id', 'read_until', 'page'],
  group: 'game',
  exact: true, // every session comes with its own start and end
  fields: [
    { key: 'username', label: 'Your Online-Go username', type: 'text', required: true, placeholder: 'yourname', help: 'The name on your profile page. Its link works too. No password or key is needed.' },
  ],
  need: 'Your Online-Go username',
  minutes: 1,
  about: 'Go on Online-Go.com (OGS): every live game you played, with its real start and end.',
  notes: 'All your live Go on Online-Go.com as one game, every sitting at its real time. Vestigo is not affiliated with Online-Go.com.',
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
      'Correspondence games are left out: they are days of waiting, not play.',
      'Puzzles, reviews, demo boards and watching games are not in what Online-Go.com lists.',
    ],
  },

  /** The name or number alone, when the profile link was pasted. */
  cleanConfig: (config) => {
    if (config.username == null) return config;
    const name = String(config.username).trim();
    const m = /online-go\.com\/(?:player|user\/view|u)\/([^?#\s]+)/i.exec(name);
    if (!m) return { ...config, username: name.replace(/^@/, '') };
    // /player/123/name, /user/view/123/name or /u/name
    const [first, second] = m[1].split('/');
    let shown = second || first;
    try { shown = decodeURIComponent(shown); } catch { /* as it was pasted */ }
    return { ...config, username: shown };
  },
  checkConfig: (config) => (/^[^/?#\s](?:[^/?#]{0,48}[^/?#\s])?$/.test(config.username ?? '') ? null : { field: 'username', message: 'That is not an Online-Go username' }),

  async fetchLibrary(account, ctx) {
    const name = String(account.config.username || '');
    if (!name) throw new ProviderError('An Online-Go username is required', { auth: true, field: 'username' });
    const unknown = () => new ProviderError('Online-Go gave an answer Vestigo does not know. Your saved games are unchanged. Try syncing again later.');
    const read = (path) => ctx.http(`${API}${path}`, { headers: HEADERS }, { leftMs: ctx.leftMs });
    const found = await read(`/?${new URLSearchParams({ username: name })}`);
    if (!Array.isArray(found?.results)) throw unknown();
    const me = found.results.find((p) => String(p?.username).toLowerCase() === name.toLowerCase());
    if (!me) throw new ProviderError(`Online-Go has no player called “${name}”`, { status: 404, field: 'username' });
    if (!Number.isSafeInteger(me.id)) throw unknown();
    // (another player's hours never go on top of these, and with none yet the list starts over)
    const same = account.state?.user_id === String(me.id);
    if (account.state?.user_id && !same && ctx.getEntry(GAME)) throw otherPlayer('Online-Go', 'username');
    const state = { ...account.state, user_id: String(me.id), persona: text(me.username, 50), read_until: same ? account.state.read_until || 0 : 0, page: same ? account.state.page || 1 : 1 };

    // oldest first: a finished game only ever joins at the end, so the page reached is a place to go on from
    let budget = !account.id ? PER_TEST : ctx.onDevice?.() ? PER_SYNC_PHONE : PER_SYNC;
    const spells = [];
    let left = 0; let failed = null; let back = false;
    for (let first = true; ; first = false) {
      if (budget-- <= 0 || ctx.stopped?.() || (ctx.leftMs?.() ?? Infinity) < 4000) { left = Math.max(1, left); break; }
      let r;
      try { r = await read(`/${me.id}/games/?${new URLSearchParams({ ordering: 'ended', ended__isnull: 'false', source: 'play', page_size: String(PAGE), page: String(state.page) })}`); } catch (err) {
        // (games taken off the list can leave it shorter than the page reached: look from the start again)
        if (err.status === 404 && state.page > 1 && !back) { back = true; state.page = 1; continue; }
        if (first) throw err;
        failed = err; left = Math.max(1, left); break;
      }
      if (!Array.isArray(r?.results)) throw unknown();
      const ends = r.results.map((g) => time(g?.ended));
      if (ends.some((e, i) => i && e != null && ends[i - 1] != null && e < ends[i - 1])) throw unknown(); // (not in the order asked for: nothing says where to go on)
      for (const [i, g] of r.results.entries()) {
        if (!ends[i] || ends[i] <= state.read_until) continue;
        const live = liveGame(g);
        if (live) spells.push(live);
        state.read_until = ends[i];
      }
      const pages = Math.ceil((Number(r.count) || 0) / PAGE);
      left = Math.max(0, pages - state.page);
      if (!r.next || r.results.length < PAGE) { left = 0; break; }
      state.page++;
    }
    // (a page back next time, in case a game before it was taken off the list)
    const warning = left ? `${failed ? `${failed.message}. ` : ''}More games are still to be read. They follow in the next syncs.` : null;
    if (!left) state.page = Math.max(1, state.page - 1);
    const existing = ctx.getEntry(GAME);
    const sessions = sittings(spells).map((s) => exactSession({ key: s.start, ...s })).filter(Boolean);
    const info = { titles: existing || sessions.length ? 1 : 0, ...(left ? { deferred: left } : {}) };
    if (!existing && !sessions.length) return { items: [], state, warning, complete: !left, info };
    const last = Math.max(existing?.last_played_at || 0, ...sessions.map((s) => s.end));
    return {
      items: [{ extId: GAME, title: TITLE, playtimeMin: (existing?.playtime_min || 0) + sessions.reduce((n, s) => n + s.minutes, 0), lastPlayedAt: last || null, iconUrl: null, coverUrl: null, sessions }],
      state, warning, complete: !left, info,
    };
  },
};
