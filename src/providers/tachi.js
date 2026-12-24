import { ProviderError } from './http.js';
import { otherPlayer } from './serveruser.js';
import { exactSession } from '../services/sync/exact.js';
import { text } from '../services/achievements.js';

// Tachi (github.com/zkldi/Tachi), the rhythm game score tracker behind Kamaitachi and Bokutachi. It
// groups the scores it is sent into sessions: scores less than two hours apart are one, from the first
// score to the last. One public call lists them all, for every game, so no key is needed.
const SITES = { __proto__: null, Kamaitachi: 'https://kamai.tachi.ac', Bokutachi: 'https://boku.tachi.ac' };
const HEADERS = { Accept: 'application/json', 'User-Agent': 'Vestigo' };
const SETTLED = 3 * 60 * 60_000; // (a session can still grow while the next score is less than two hours away)

// by the site's own names; its ways to play one game (single and double, pad and keyboard) are one game here
const GAMES = {
  __proto__: null, iidx: 'beatmania IIDX', museca: 'MÚSECA', sdvx: 'SOUND VOLTEX', bms: 'BMS', gitadora: 'GITADORA', chunithm: 'CHUNITHM', wacca: 'WACCA', jubeat: 'jubeat',
  popn: 'pop’n music', maimai: 'maimai', maimaidx: 'maimai DX', pms: 'PMS', usc: 'Unnamed SDVX Clone', itg: 'In the Groove', arcaea: 'Arcaea', ongeki: 'O.N.G.E.K.I.', ddr: 'Dance Dance Revolution',
};

export const tachi = {
  id: 'tachi',
  identity: ['user_id'],
  label: 'Tachi',
  group: 'tracker',
  exact: true, // every session comes with its own start and end
  fields: [
    { key: 'site', label: 'Site', type: 'select', options: Object.keys(SITES), required: true, help: 'Kamaitachi is for arcade games, Bokutachi for games at home.' },
    { key: 'username', label: 'Your username there', type: 'text', required: true, placeholder: 'yourname', help: 'The name on your profile page. Its link works too. No password or key is needed.' },
  ],
  need: 'Your Kamaitachi or Bokutachi username',
  minutes: 1,
  about: 'Rhythm games whose scores you send to Kamaitachi or Bokutachi: every session, from its first score to its last.',
  notes: 'Each game’s sessions, worked out by the site from the times of your scores. Breaks of up to two hours between songs count as part of a session. Vestigo is not affiliated with Tachi.',
  profile: {
    history: {
      update: 'on-exit',
      last_played: 'end',
      complete_library: false,
    },
  },
  capabilities: {
    lifetime: 'the sum of your sessions',
    recent: null,
    last_played: 'the last score of your latest session',
    first_played: 'the first score of your first session',
    play_count: null,
    per_device: null,
    presence: null,
    history_anchors: null,
    achievements: null,
    rate_limit: '500 requests a minute; Vestigo makes 2 a sync',
    limitations: [
      'Times come from your scores: a break of up to two hours between songs counts, and the song before the first score does not.',
      'A session with a single score has no length, so it is left out. So are scores sent without their times.',
      'A session shows up three hours after its last score.',
    ],
  },

  /** The name alone and its site, when the profile link was pasted. */
  cleanConfig: (config) => {
    if (config.username == null) return config;
    const name = String(config.username).trim();
    const m = /(kamai|boku)\.tachi\.ac\/u\/([^/?#\s]+)/i.exec(name);
    return m ? { ...config, username: m[2], site: /^kamai$/i.test(m[1]) ? 'Kamaitachi' : 'Bokutachi' } : { ...config, username: name.replace(/^@/, '') };
  },
  checkConfig: (config) => {
    if (!SITES[config.site]) return { field: 'site', message: 'Choose Kamaitachi or Bokutachi' };
    return /^[a-z0-9_-]{2,30}$/i.test(config.username ?? '') ? null : { field: 'username', message: `That is not a ${config.site} username` };
  },

  async fetchLibrary(account, ctx) {
    const { site, username } = account.config;
    const base = SITES[site];
    if (!base || !username) throw new ProviderError('A Kamaitachi or Bokutachi username is required', { auth: true, field: 'username' });
    const ask = async (path) => {
      let r;
      try { r = await ctx.http(`${base}/api/v1/users/${encodeURIComponent(username)}${path}`, { headers: HEADERS }, { timeoutMs: 30_000, leftMs: ctx.leftMs }); } catch (err) {
        if (err.status === 404 && !path) throw new ProviderError(`${site} has no player called “${username}”`, { status: 404, field: 'username' });
        throw err;
      }
      if (r?.success !== true || r.body == null) throw new ProviderError(`${site} gave an answer Vestigo does not know. Your saved games are unchanged. Try syncing again later.`);
      return r.body;
    };
    const me = await ask('');
    if (!Number.isSafeInteger(me.id)) throw new ProviderError(`${site} did not say who “${username}” is. Your saved games are unchanged.`);
    if (account.state?.user_id && account.state.user_id !== `${site}:${me.id}` && Object.keys(GAMES).some((g) => ctx.getEntry(g))) throw otherPlayer(site, 'username');
    const list = await ask('/sessions/calendar');
    if (!Array.isArray(list)) throw new ProviderError(`${site} returned no list of sessions. Your saved games are unchanged. Try syncing again later.`);

    const now = Date.now();
    const games = new Map();
    for (const s of list) {
      const extId = text(s?.game, 40)?.split('-')[0];
      const key = text(s?.sessionID, 100);
      if (!extId || !key || !(s.timeEnded <= now - SETTLED)) continue;
      const one = exactSession({ key, start: s.timeStarted, end: s.timeEnded }, now);
      if (!one) continue;
      if (!games.has(extId)) games.set(extId, []);
      games.get(extId).push(one);
    }
    const items = [...games].map(([extId, sessions]) => {
      const existing = ctx.getEntry(extId);
      return {
        extId, title: GAMES[extId] ?? extId, iconUrl: null, coverUrl: null, sessions,
        playtimeMin: Math.max(existing?.playtime_min || 0, sessions.reduce((n, s) => n + s.minutes, 0)),
        lastPlayedAt: Math.max(existing?.last_played_at || 0, ...sessions.map((s) => s.end)),
      };
    });
    return { items, state: { ...account.state, user_id: `${site}:${me.id}`, persona: text(me.username, 40) }, complete: true, info: { titles: items.length } };
  },
};
