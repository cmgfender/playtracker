import { ProviderError, spacer } from './http.js';
import { baseUrl, addressProblem } from './address.js';
import { newPerson, serverUser } from './serveruser.js';
import { exactSession } from '../services/sync/exact.js';
import { PLAYED_ON, playedOn } from '../services/playedon.js';
import { text } from '../services/achievements.js';

// RomM (github.com/rommapp/romm), a self-hosted library of ROMs. It keeps every play session its web
// player and its device apps report, each with a start, an end and the time played, so nothing here
// is worked out from totals: a sync reads the session list and writes the ones it does not have.
const PAGE = 1000;
const MAX_PAGES = 500;
/** Games whose name and cover are read in one sync: the rest follow in the next, minutes later. */
const PER_SYNC = 300;
const PER_SYNC_PHONE = 60;
const PER_TEST = 10;
const GAP_MS = 40;

/** RomM's times are ISO; ones without a zone are UTC. */
export function rommTime(v) {
  const s = String(v ?? '');
  if (!/^\d{4}-\d\d-\d\d[T ]\d\d:\d\d/.test(s)) return null;
  const t = Date.parse(/(?:Z|[+-]\d\d:?\d\d)$/i.test(s) ? s : `${s.replace(' ', 'T')}Z`);
  return Number.isFinite(t) && t > 0 ? t : null;
}

// RomM's platform slugs, where Vestigo's own name for the console is not the same word
const SLUGS = { __proto__: null, dc: 'dreamcast', win: 'pc', dos: 'pc', linux: 'pc', browser: 'pc', sfam: 'snes', famicom: 'nes', fds: 'nes', xbox: 'xbox_og', xboxcloudgaming: 'xbox', 'new-nintendo-3ds': '3ds', 'switch-2': 'switch2', sega32: 'genesis', segacd: 'genesis' };
/** The console a ROM is for, as Vestigo names it; one it does not know keeps RomM's name. */
export const rommKey = (slug) => SLUGS[slug] ?? playedOn(slug).platform;
export function rommConsole(slug, name) {
  const key = rommKey(slug);
  return slug && Object.hasOwn(PLAYED_ON, key) && key !== 'other' ? PLAYED_ON[key] : text(name, 60) ?? text(slug, 60);
}

/** How a session Vestigo reported to RomM (src/reporting/romm.js) is known when RomM lists it: its ROM and its start, to the second. */
export const rommEcho = (rom, start) => `${rom}@${Math.floor(start / 1000)}`;

const cover = (v) => { const u = String(v ?? '').replace(/^\/\//, 'https://'); return /^https:\/\/[^\s"'<>]+$/.test(u) ? u : null; };
const metaOf = (e) => { try { return JSON.parse(e?.meta || '{}') || {}; } catch { return {}; } };
const histOf = (e) => { try { return JSON.parse(e?.hist || '{}') || {}; } catch { return {}; } };

export const romm = {
  id: 'romm',
  identity: ['romm_user'],
  label: 'RomM',
  group: 'server',
  exact: true, // every session comes with its own start and end
  fields: [
    { key: 'url', label: 'Your RomM address', type: 'text', required: true, placeholder: 'http://192.168.1.20:8080', help: 'The address you open RomM at.' },
    { key: 'token', label: 'Client API token', type: 'password', required: true, placeholder: 'rmm_…',
      steps: [
        'In RomM, open the menu and choose Client API Tokens.',
        'Create a token that can read your profile, ROMs, your ROM data and devices (me.read, roms.read, roms.user.read, devices.read).',
        'Copy the token and paste it here. RomM shows it once.',
      ] },
    { key: 'presence', label: 'See when you start and stop playing', type: 'select', options: ['on', 'off'], required: false, help: 'Asks RomM what you are playing every 2 minutes.' },
  ],
  need: 'Your own RomM server and a client API token',
  minutes: 3,
  about: 'Retro games played through RomM, in its web player or on a device that reports to it: every session with its real start and end.',
  notes: 'Every play session with its exact start and end, the console of each game, covers, and live "currently playing".',
  profile: {
    history: {
      update: 'on-exit',
      last_played: 'end',
      complete_library: false, // (a file removed from the server keeps its play here)
    },
    presence: { interval_sec: 120, sync_after_sec: 60 },
  },
  capabilities: {
    lifetime: 'the sum of your play sessions',
    recent: null,
    last_played: 'the end of the latest session',
    first_played: 'the start of the first session',
    play_count: null,
    per_device: 'console of each game',
    presence: 'GET /api/activity',
    history_anchors: null,
    achievements: null,
    rate_limit: 'none (your own server)',
    limitations: [
      'Only play that RomM was told about: its web player, and apps or devices that send it play sessions.',
      'A session you delete in RomM after a sync stays here until you delete it here too.',
      'If the same play is also counted by RetroAchievements, the game holds it twice. Exclude one of the two copies on the game page.',
    ],
  },

  checkConfig: (config) => {
    const url = addressProblem(config.url);
    return url ? { field: 'url', message: url } : null;
  },

  async ask(account, ctx, path, how = {}) {
    const base = baseUrl(account.config.url);
    try {
      // (a redirect is not followed: it would leave the token behind, or hand it to another server)
      return await ctx.http(`${base}/api${path}`, { headers: { Authorization: `Bearer ${String(account.config.token).trim()}`, Accept: 'application/json' }, redirect: 'manual' }, { timeoutMs: 20_000, ...how });
    } catch (err) {
      if (err.status === 401) throw new ProviderError('RomM turned down the token. Create a new one in RomM and paste it here.', { status: 401, auth: true, field: 'token' });
      // (a web page, not RomM's own refusal: a proxy or network in front of it, which says nothing of the token)
      if (err.status === 403 && !err.blocked) throw new ProviderError('The RomM token is not allowed to read your play. Create one with me.read, roms.read, roms.user.read and devices.read.', { status: 403, auth: true, field: 'token' });
      if (err.status >= 300 && err.status < 400) throw new ProviderError(`${base} sends visitors to another address. Use that one instead (https instead of http, for example).`, { status: err.status, field: 'url' });
      if (/invalid JSON/.test(err.message) || (err.status === 404 && path === '/users/me')) throw new ProviderError(`${base} answered, but not as RomM does. Check the address.`, { status: err.status, field: 'url' });
      throw err;
    }
  },

  /** Every session the server has of yours: Map of rom id -> sessions. */
  async sessions(account, ctx) {
    const now = Date.now();
    const byRom = new Map();
    const seen = new Set();
    for (let page = 0; ; page++) {
      if (page >= MAX_PAGES) throw new ProviderError('RomM kept sending more play sessions than it can hold. Your saved games are unchanged.');
      let list;
      try { list = await this.ask(account, ctx, `/play-sessions?limit=${PAGE}&offset=${page * PAGE}`); } catch (err) {
        if (err.status === 404) throw new ProviderError('This RomM server does not keep play sessions. Update RomM to its latest version.', { status: 404, field: 'url' });
        throw err;
      }
      if (!Array.isArray(list)) throw new ProviderError('RomM returned no list of play sessions. Your saved games are unchanged. Try syncing again later.');
      // (looked up after each answer: a report can go out while this one is on its way)
      const sent = ctx.reported?.('romm') ?? new Set();
      let news = 0;
      for (const s of list) {
        if (seen.has(s?.id)) continue; // (one saved during the read moves the others down a place)
        seen.add(s?.id); news++;
        // (a session whose file was removed from the server names no game any more)
        if (!Number.isSafeInteger(s?.rom_id)) continue;
        const one = exactSession({ id: s.id, start: rommTime(s.start_time), end: rommTime(s.end_time), ms: Number(s.duration_ms) }, now);
        if (!one || sent.has(rommEcho(s.rom_id, one.start))) continue; // (ours, coming back)
        if (!byRom.has(s.rom_id)) byRom.set(s.rom_id, []);
        byRom.get(s.rom_id).push(one);
      }
      if (list.length < PAGE || !news) return byRom;
    }
  },

  async fetchLibrary(account, ctx) {
    const cfg = account.config;
    if (!cfg.url || !cfg.token) throw new ProviderError('A RomM address and a client API token are required', { auth: true });
    const state = { ...account.state };
    const me = await this.ask(account, ctx, '/users/me');
    if (!Number.isSafeInteger(me?.id)) throw new ProviderError('RomM did not say whose token this is. Create a new one in RomM and paste it here.', { auth: true, field: 'token' });
    // A server set up again starts its ids over: its rom 12 is not the old rom 12. Its games are
    // copies of their own then, beside the ones already read.
    const { who, fresh } = serverUser(state.romm_user, me.id, rommTime(me.created_at));
    if (fresh) newPerson(state, state.romm_user, who);
    Object.assign(state, { romm_user: who, user_id: me.id, persona: text(me.username, 80) });
    const ext = (rom) => (state.epoch ? `${state.epoch}-${rom}` : String(rom));

    const byRom = await this.sessions(account, ctx);
    const gap = spacer(GAP_MS);
    let budget = !account.id ? PER_TEST : ctx.onDevice?.() ? PER_SYNC_PHONE : PER_SYNC;
    const items = [];
    const deferred = [];
    // the games played last come first, so what you play now never waits for the rest
    const latest = (list) => list.reduce((m, s) => Math.max(m, s.end), 0);
    for (const [rom, sessions, at] of [...byRom].map(([r, l]) => [r, l, latest(l)]).sort((a, b) => b[2] - a[2])) {
      const extId = ext(rom);
      const existing = ctx.getEntry(extId);
      const known = histOf(existing).exact_id ?? 0;
      const item = { extId, playtimeMin: sessions.reduce((n, s) => n + s.minutes, 0), lastPlayedAt: at, firstPlayedAt: Math.min(...sessions.map((s) => s.start)) };
      if (existing && !sessions.some((s) => s.id > known)) {
        items.push({ ...item, title: existing.title, meta: metaOf(existing), sessions: [] });
        continue;
      }
      if (budget <= 0 || ctx.stopped?.() || (ctx.leftMs?.() ?? Infinity) < 4000) { deferred.push(extId); continue; }
      budget--;
      await gap();
      let r;
      try {
        r = await this.ask(account, ctx, `/roms/${rom}/simple`, { retries: 1, leftMs: ctx.leftMs });
      } catch (err) {
        if (err.auth) throw err;
        if (err.status !== 404) { deferred.push(extId); if (err.outOfTime) budget = 0; }
        continue; // (404: hidden from you on the server)
      }
      const device = rommConsole(r?.platform_slug, r?.platform_custom_name || r?.platform_display_name);
      items.push({
        ...item, title: text(r?.name, 300) ?? text(r?.fs_name_no_tags, 300) ?? existing?.title ?? `ROM ${rom}`, coverUrl: cover(r?.url_cover),
        meta: { ...metaOf(existing), ...(device ? { device } : {}) },
        sessions: sessions.map((s) => ({ ...s, device })),
      });
    }
    // (nothing is lost by waiting: a session is known by its id, and written when its game is read)
    state.deferred_titles = deferred;
    state.deferred_by = deferred.length ? 'device' : null;
    const warning = deferred.length ? `${items.length} of ${byRom.size} games read. The rest follow in the next syncs.` : null;
    return { items, state, warning, complete: !deferred.length, info: { titles: byRom.size, deferred: deferred.length } };
  },

  async presence(account, ctx) {
    const id = account.state?.user_id;
    if (!id) return null;
    let list;
    try { list = await this.ask(account, ctx, '/activity', { retries: 0 }); } catch (err) { if (err.status === 404) return null; throw err; }
    if (!Array.isArray(list)) return null;
    const mine = new Map();
    for (const a of list) if (a?.user_id === id && Number.isSafeInteger(a.rom_id)) mine.set(a.rom_id, a);
    const playing = [...mine.values()].map((a) => ({
      extId: account.state.epoch ? `${account.state.epoch}-${a.rom_id}` : String(a.rom_id),
      title: text(a.rom_name, 300), device: rommConsole(a.platform_slug, a.platform_name),
    }));
    return { playing, online: playing.length ? 'Online' : null };
  },
};
