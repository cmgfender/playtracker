import { ProviderError } from './http.js';
import { newPerson } from './serveruser.js';
import { minutesValue } from '../util.js';
import { text } from '../services/achievements.js';

// TETR.IO's public API (tetr.io/about/api). A profile gives the seconds spent playing, on and
// offline, so all of TETR.IO is one game here, whose total is compared from one sync to the next.
const API = 'https://ch.tetr.io/api';
const GAME = 'tetrio';
const TITLE = 'TETR.IO';
const NAME = /^[a-z0-9_-]{3,30}$/i;

const time = (v) => { const t = Date.parse(String(v ?? '')); return Number.isFinite(t) ? t : null; };

export const tetrio = {
  id: 'tetrio',
  identity: ['user_id'],
  label: 'TETR.IO',
  group: 'game',
  fields: [
    { key: 'username', label: 'Your TETR.IO username', type: 'text', required: true, placeholder: 'yourname', help: 'The name on your TETRA CHANNEL page. Its link works too. No password or key is needed.' },
  ],
  need: 'Your TETR.IO username',
  minutes: 1,
  about: 'The time you have spent playing TETR.IO, on and offline.',
  notes: 'All of TETR.IO as one game. Your play time has to be visible on your profile.',
  profile: {
    history: {
      update: 'on-exit',
      lag_min: 10,
      last_played: null,
      single_title: true,
      complete_library: true,
    },
  },
  capabilities: {
    lifetime: 'GET /api/users/{name}: gametime (seconds)',
    recent: null,
    last_played: null,
    first_played: null,
    play_count: null,
    per_device: null,
    presence: null,
    history_anchors: 'the day you joined TETR.IO',
    achievements: null,
    rate_limit: 'about one request a second; Vestigo makes 1 a sync',
    limitations: [
      'All modes count together, as one game.',
      'TETR.IO refreshes a profile every 5 minutes, and does not say when you last played.',
      'A player who joined as a guest has no profile to read.',
    ],
  },

  /** The username alone, when the profile link was pasted. */
  cleanConfig: (config) => {
    if (config.username == null) return config;
    const name = String(config.username).trim();
    return { ...config, username: (/tetr\.io\/(?:#u:|u\/|users\/)([^/?#\s]+)/i.exec(name)?.[1] ?? name).toLowerCase() };
  },
  checkConfig: (config) => (NAME.test(config.username ?? '') ? null : { field: 'username', message: 'That is not a TETR.IO username' }),

  async fetchLibrary(account, ctx) {
    const name = account.config.username;
    if (!name) throw new ProviderError('A TETR.IO username is required', { auth: true, field: 'username' });
    const missing = () => new ProviderError(`TETR.IO has no player called “${name}”`, { field: 'username' });
    let r;
    try { r = await ctx.http(`${API}/users/${encodeURIComponent(name)}`, { headers: { Accept: 'application/json', 'User-Agent': 'Vestigo' } }); } catch (err) {
      if (err.status === 404) throw missing();
      throw err;
    }
    if (r?.success === false && /no such user|not exist|not found/i.test(r.error?.msg ?? '')) throw missing();
    const me = r?.data;
    if (r?.success !== true || !/^[\w-]{1,100}$/.test(typeof me?._id === 'string' ? me._id : '')) throw new ProviderError('TETR.IO did not answer with your profile. Your saved time is unchanged. Try syncing again later.');
    const id = String(me._id);
    const was = account.state?.user_id;
    const state = { ...account.state, user_id: id, persona: text(me.username, 40), account_created_at: time(me.ts) ?? undefined };
    // (another player, under this name or a new one: kept apart from what was here)
    if (was && was !== id) newPerson(state, was, id);
    if (me.gametime === -1) throw new ProviderError('Your TETR.IO profile hides its play time. Show it in TETR.IO’s account settings, then sync again.', { field: 'username' });
    if (!Number.isFinite(me.gametime) || me.gametime < 0) throw new ProviderError('TETR.IO did not say how long you have played. Your saved time is unchanged. Try syncing again later.');
    const playtimeMin = minutesValue(Math.floor(me.gametime / 60));
    const extId = state.epoch ? `${state.epoch}-${GAME}` : GAME;
    if (!playtimeMin && !ctx.getEntry(extId)) return { items: [], state, complete: true, info: { titles: 0 } };
    return { items: [{ extId, title: TITLE, playtimeMin, lastPlayedAt: null, iconUrl: null, coverUrl: null }], state, complete: true, info: { titles: 1 } };
  },
};
