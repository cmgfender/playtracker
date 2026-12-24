import { minutesValue } from '../util.js';
import { ProviderError } from './http.js';
import { otherPlayer } from './serveruser.js';
import { text } from '../services/achievements.js';

// Lichess' official API (lichess.org/api). A profile gives the time you have spent playing since you
// joined, for all of chess as one: here it is one game, "Lichess", whose total is compared from one
// sync to the next. Everything read is on your public profile, so no key is needed.
// (both ask every client to say what it is)
const HEADERS = { Accept: 'application/json', 'User-Agent': 'Vestigo' };
const NAME = /^[a-z0-9][a-z0-9_-]{1,29}$/i;

const time = (v) => (Number.isFinite(v) && v > 0 ? v : null);

/** What a site running Lichess' software shares: a username, and the public answers about that player. */
export function lilaAccount({ id, label, host }) {
  const api = `https://${host}/api`;
  const LINK = new RegExp(`${host.replace('.', '\\.')}/@/([^/?#\\s]+)`, 'i');
  return {
    identity: ['user_id'],
    /** The username alone, when the profile link was pasted. */
    cleanConfig: (config) => {
      const name = String(config.username ?? '').trim();
      const m = LINK.exec(name);
      return config.username == null ? config : { ...config, username: m?.[1] ?? name.replace(/^@/, '') };
    },
    checkConfig: (config) => (NAME.test(config.username ?? '') ? null : { field: 'username', message: `That is not a ${label} username` }),

    async fetchLibrary(account, ctx) {
      const name = account.config.username;
      if (!name) throw new ProviderError(`A ${label} username is required`, { auth: true, field: 'username' });
      const missing = () => new ProviderError(`${label} has no player called “${name}”`, { field: 'username' });
      let me;
      try { me = await ctx.http(`${api}/user/${encodeURIComponent(name)}?profile=false`, { headers: HEADERS }); } catch (err) {
        if (err.status === 404) throw missing();
        throw err;
      }
      if (!me?.id) throw missing();
      if (me.disabled || me.closed) throw new ProviderError(`The ${label} account “${name}” is closed`, { field: 'username' });
      const state = { ...account.state, user_id: String(me.id), persona: text(me.username, 40), account_created_at: time(me.createdAt) ?? undefined };
      const seconds = me.playTime?.total;
      // (a profile without its time is an incomplete answer, never "0 minutes")
      if (!Number.isFinite(seconds) || seconds < 0) throw new ProviderError(`${label} did not say how long you have played. Your saved time is unchanged. Try syncing again later.`);
      const existing = ctx.getEntry(id);
      const was = account.state?.user_id;
      if (existing && was && was !== state.user_id) throw otherPlayer(label, 'username');
      const playtimeMin = minutesValue(Math.floor(seconds / 60));
      let last = existing?.last_played_at ?? null;
      if (!existing || existing.playtime_min !== playtimeMin) {
        try {
          // (one game is one line, so it reads as JSON; nobody's first game is an empty answer)
          const g = await ctx.http(`${api}/games/user/${encodeURIComponent(me.id)}?max=1&moves=false&tags=false`, { headers: { ...HEADERS, Accept: 'application/x-ndjson' } }, { retries: 1 });
          last = time(g?.lastMoveAt) ?? last;
        } catch (err) {
          // (the total still counts: its play is placed by the sync times)
          ctx.warn?.(`The last game could not be read: ${err.message}`);
          last = null;
        }
      }
      if (!playtimeMin && !existing) return { items: [], state, complete: true, info: { titles: 0 } };
      return { items: [{ extId: id, title: label, playtimeMin, lastPlayedAt: last, iconUrl: null, coverUrl: null }], state, complete: true, info: { titles: 1 } };
    },

    async presence(account, ctx) {
      const user = account.state?.user_id;
      if (!user) return null;
      const list = await ctx.http(`${api}/users/status?ids=${encodeURIComponent(user)}`, { headers: HEADERS }, { retries: 0 });
      const me = Array.isArray(list) ? list.find((u) => u?.id === user) : null;
      if (!me) return null;
      return { playing: me.playing ? [{ extId: id, title: label }] : [], online: me.online ? 'Online' : null };
    },
  };
}

export const lichess = {
  id: 'lichess',
  label: 'Lichess',
  group: 'game',
  fields: [
    { key: 'username', label: 'Your Lichess username', type: 'text', required: true, placeholder: 'yourname', help: 'The name on your profile page. Its link works too. No password or key is needed.' },
    { key: 'presence', label: 'See when you start and stop playing', type: 'select', options: ['on', 'off'], required: false, help: 'Asks Lichess whether you are in a game every 2 minutes, so sessions get close start and end times.' },
  ],
  need: 'Your Lichess username',
  minutes: 1,
  about: 'Chess on lichess.org: the time you have spent playing, and when you last played.',
  notes: 'All your chess on Lichess as one game: total time playing, the last game, and live "currently playing".',
  profile: {
    history: {
      update: 'on-exit', // the time of a game is added when it ends
      lag_min: 1,
      last_played: 'end',
      single_title: true,
      complete_library: true,
    },
    presence: { interval_sec: 120, sync_after_sec: 300 },
  },
  capabilities: {
    lifetime: 'GET /api/user/{name}: playTime.total (seconds)',
    recent: null,
    last_played: 'the last move of your latest game',
    first_played: null,
    play_count: null,
    per_device: null,
    presence: 'GET /api/users/status',
    history_anchors: 'the day you joined Lichess',
    achievements: null,
    rate_limit: 'one request at a time; Vestigo makes 2 a sync',
    limitations: [
      'All variants and speeds count together, as one game.',
      'Puzzles, studies and analysis are not in the time Lichess reports.',
    ],
  },

  ...lilaAccount({ id: 'lichess', label: 'Lichess', host: 'lichess.org' }),
};
