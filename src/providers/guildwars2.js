import { minutesValue } from '../util.js';
import { ProviderError } from './http.js';
import { otherPlayer } from './serveruser.js';
import { text } from '../services/achievements.js';

// Guild Wars 2's official API (wiki.guildwars2.com/wiki/API:Main), with a key you make on your
// ArenaNet account. Each character says how many seconds it was played; the game's total is their sum.
const API = 'https://api.guildwars2.com/v2';
// (from this version of the API's answers on, a character says when it was last changed)
const VERSION = '2019-12-19T00:00:00.000Z';
const GAME = 'guildwars2';
const TITLE = 'Guild Wars 2';

const time = (v) => { const t = Date.parse(String(v ?? '')); return Number.isFinite(t) && t > 0 ? t : null; };
/** A character is its name and the moment it was made: a name given to a new one is another character. */
const keyOf = (c) => `${c.name}|${c.created ?? ''}`;
const SAME_MOMENT = 60_000;
const nameIn = (k) => k.slice(0, k.lastIndexOf('|'));
const madeIn = (k) => time(k.slice(k.lastIndexOf('|') + 1));
/**
 * The key a character had before, when it is no longer listed and not older in play: under an earlier
 * name, made at the same moment (written in any form: "…Z" or "….000Z"), or under its own name with its
 * moment written differently: unreadable, or a little apart. (A new character given a deleted one's name
 * was made at another time altogether, and stays apart: the deleted one's hours are yours too.)
 */
const earlierKey = (c, kept, here) => {
  const made = time(c.created);
  const gone = Object.keys(kept).filter((k) => !here.has(k) && kept[k] <= c.age);
  return gone.find((k) => madeIn(k) === made) ?? gone.find((k) => nameIn(k) === c.name && (madeIn(k) == null || Math.abs(madeIn(k) - made) <= SAME_MOMENT));
};

export const guildwars2 = {
  id: 'guildwars2',
  identity: ['gw2_id', 'characters'],
  label: 'Guild Wars 2',
  group: 'game',
  fields: [
    { key: 'api_key', label: 'API key', type: 'password', required: true,
      steps: [
        'Open https://account.arena.net/applications and sign in.',
        'Choose New Key, give it a name, and tick “characters” (“account” is always on).',
        'Copy the key and paste it here.',
      ] },
  ],
  need: 'A Guild Wars 2 API key from your ArenaNet account',
  minutes: 2,
  about: 'The time played in Guild Wars 2, added up over all your characters.',
  notes: 'Total time played over your characters and when you last played.',
  profile: {
    history: {
      update: 'on-exit',
      last_played: 'end',
      single_title: true,
      complete_library: true,
    },
  },
  capabilities: {
    lifetime: 'GET /v2/characters: age (seconds), added up',
    recent: null,
    last_played: 'the latest change to a character',
    first_played: 'the day your oldest character was made',
    play_count: null,
    per_device: null,
    presence: null,
    history_anchors: 'the day your account and its oldest character were made',
    achievements: null,
    rate_limit: 'Vestigo makes 2 requests a sync',
    limitations: [
      'Characters you deleted before connecting are not counted. Ones deleted later keep their time here.',
      'If you start the game through Steam, Steam counts it too. Exclude one of the two copies on the game page.',
    ],
  },

  async ask(account, ctx, path) {
    try {
      return await ctx.http(`${API}${path}${path.includes('?') ? '&' : '?'}v=${VERSION}`, { headers: { Authorization: `Bearer ${String(account.config.api_key).trim()}`, Accept: 'application/json' } });
    } catch (err) {
      if (err.status === 401 || (err.status === 400 && /key|token/i.test(err.message))) throw new ProviderError('Guild Wars 2 turned down the API key. Copy it again from https://account.arena.net/applications', { status: err.status, auth: true, field: 'api_key' });
      if (err.status === 403) throw new ProviderError('This Guild Wars 2 key cannot read your characters. Make a new one with “characters” ticked.', { status: 403, auth: true, field: 'api_key' });
      throw err;
    }
  },

  async fetchLibrary(account, ctx) {
    if (!account.config.api_key) throw new ProviderError('A Guild Wars 2 API key is required', { auth: true, field: 'api_key' });
    const me = await this.ask(account, ctx, '/account');
    if (!me?.id) throw new ProviderError('Guild Wars 2 did not say whose key this is. Try syncing again later.');
    const list = await this.ask(account, ctx, '/characters?ids=all');
    if (!Array.isArray(list) || list.some((c) => typeof c?.name !== 'string' || !Number.isFinite(c.age) || c.age < 0 || !time(c.created))) { // (without its date a character would count as a new one)
      throw new ProviderError('Guild Wars 2 returned an incomplete list of characters. Your saved time is unchanged. Try syncing again later.');
    }
    const old = account.state || {};
    if (old.gw2_id && old.gw2_id !== String(me.id) && ctx.getEntry(GAME)) throw otherPlayer('Guild Wars 2', 'api_key');
    // a key of another account is another player's characters: the ones kept are not theirs
    const kept = old.gw2_id === me.id ? { ...old.characters } : {};
    // (a deleted character leaves the list, and its time stays yours; one that is here says its own)
    const here = new Set(list.map(keyOf));
    for (const c of list) {
      const was = keyOf(c) in kept ? null : earlierKey(c, kept, here);
      if (was) delete kept[was]; // (or its whole time would count again)
      kept[keyOf(c)] = Math.max(Math.floor(c.age), kept[keyOf(c)] || 0);
    }
    const state = { ...old, gw2_id: String(me.id), persona: text(me.name, 60), account_created_at: time(me.created) ?? undefined, characters: kept };
    const seconds = Object.values(kept).reduce((n, s) => n + s, 0);
    const playtimeMin = minutesValue(Math.floor(seconds / 60));
    if (!playtimeMin && !ctx.getEntry(GAME)) return { items: [], state, complete: true, info: { titles: 0 } };
    const seen = list.map((c) => time(c.last_modified)).filter(Boolean);
    const made = list.map((c) => time(c.created)).filter(Boolean);
    return {
      items: [{ extId: GAME, title: TITLE, playtimeMin, lastPlayedAt: seen.length ? Math.max(...seen) : null, firstPlayedAt: made.length ? Math.min(...made) : null, iconUrl: null, coverUrl: null }],
      state, complete: true, info: { titles: 1 },
    };
  },
};
