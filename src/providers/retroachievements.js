import { minutesValue } from '../util.js';
import { noAnswer, ProviderError, spacer } from './http.js';
import { otherPlayer } from './serveruser.js';
import { text, percent } from '../services/achievements.js';

// RetroAchievements' official web API (api-docs.retroachievements.org). It lists every game you
// played with its last played time, 50 a page, but gives the time played one game at a time. So a
// sync reads the list, then asks only for games that were played since they were last read.
const API = 'https://retroachievements.org/API';
const MEDIA = 'https://media.retroachievements.org';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const PAGE = 50;
const MAX_PAGES = 400;
/** Games read one by one in a sync, and requests in an hour. The API documents no limit: these are ours. */
const PER_SYNC = 100;
const PER_SYNC_PHONE = 30;
const PER_TEST = 10;
const PER_HOUR = 1000;
const GAP_MS = 300;
const KEPT_MS = 10 * 60_000;
/** The site adds up a session a little after it moves the last played time: a game read this soon is read once more. */
const SETTLES = 2 * HOUR;
/** A game that keeps failing is listed without its time after this many tries. */
const TRIES = 3;
/** An emulator reports every two minutes while a game runs. */
const PLAYING_MS = 5 * MIN;

/** "2026-05-01 18:20:00", which the API writes in UTC, as epoch ms. */
export function raTime(v) {
  const m = /^(\d{4}-\d\d-\d\d)[ T](\d\d:\d\d:\d\d)/.exec(String(v ?? ''));
  const t = m ? Date.parse(`${m[1]}T${m[2]}Z`) : NaN;
  return Number.isFinite(t) && t > 0 ? t : null;
}

// the site's console names, where Vestigo uses another (playedon.js knows the rest by name)
const CONSOLES = {
  __proto__: null,
  'Genesis/Mega Drive': 'Genesis / Mega Drive', 'SNES/Super Famicom': 'SNES', 'NES/Famicom': 'NES', 'Famicom Disk System': 'NES',
  PlayStation: 'PlayStation', 'PlayStation Portable': 'PSP', Xbox: 'Xbox (original)', 'Nintendo DSi': 'Nintendo DS', DOS: 'PC',
};
export const raConsole = (name) => { const n = text(name, 60); return n ? CONSOLES[n] || n : null; };

/**
 * The game's name as other platforms write it: "Legend of Zelda, The: Ocarina of Time" with its
 * article in front, a bonus set ("Game [Subset - Bonus]") as the game it belongs to, and
 * "~Hack~ Name" as "Name (Hack)", so a hack never joins the game it changes.
 */
export function raTitle(raw) {
  let t = String(raw ?? '').trim().replace(/\s*\[Subset - [^\]]*\]\s*$/i, '');
  const tags = [];
  for (let m; (m = /^~([^~]+)~\s*/.exec(t));) { tags.push(m[1].trim()); t = t.slice(m[0].length); }
  t = t.replace(/^([^:|]+?), (The|A|An)(?=$|:| - | \|)/, '$2 $1');
  return (t + tags.map((x) => ` (${x})`).join('')).trim() || String(raw ?? '').trim();
}

const image = (path) => (/^\/[\w/.-]+$/.test(String(path ?? '')) ? MEDIA + path : null);

/** A game's achievements from API_GetGameInfoAndUserProgress. */
export function parseRaAchievements(game) {
  const list = Object.values(game?.Achievements || {}).filter((a) => a && a.ID != null);
  const players = Number(game?.NumDistinctPlayers);
  return list.map((a, i) => {
    // (a hardcore unlock is a casual one too; the earlier of the two is when you earned it)
    const at = [raTime(a.DateEarned), raTime(a.DateEarnedHardcore)].filter(Boolean);
    return {
      id: String(a.ID),
      name: text(a.Title) ?? String(a.ID), description: text(a.Description),
      icon_url: image(`/Badge/${a.BadgeName}.png`), icon_locked_url: image(`/Badge/${a.BadgeName}_lock.png`),
      unlocked: at.length > 0, unlocked_at: at.length ? Math.min(...at) : null,
      // (points stay out: Vestigo adds points up as Xbox gamerscore)
      rarity: players > 0 ? percent(Math.min(100, Number(a.NumAwarded) / players * 100)) : null, points: null, grade: null,
      hidden: null, group: null, sort: Number.isFinite(Number(a.DisplayOrder)) ? Number(a.DisplayOrder) * 1000 + i : i,
    };
  }).sort((a, b) => a.sort - b.sort).map((a, i) => ({ ...a, sort: i }));
}

/** Where one player's achievements in a game wait, for a few minutes, after the sync that read them. */
const keptKey = (account, id) => `ra:${account.state?.ulid || account.config.username}:${id}`;

const metaOf = (e) => { try { return JSON.parse(e?.meta || '{}') || {}; } catch { return {}; } };

export const retroachievements = {
  id: 'retroachievements',
  identity: ['ulid'],
  label: 'RetroAchievements',
  group: 'tracker',
  fields: [
    { key: 'username', label: 'Your RetroAchievements username', type: 'text', required: true, placeholder: 'yourname', help: 'The name on your profile page. Its link works too.' },
    { key: 'api_key', label: 'Web API key', type: 'password', required: true,
      steps: [
        'Open https://retroachievements.org/settings and sign in.',
        'Find the Keys section and copy the Web API Key.',
        'Paste it here.',
      ] },
    { key: 'presence', label: 'See when you start and stop playing', type: 'select', options: ['on', 'off'], required: false, help: 'Checks what you are playing every 3 minutes, so sessions get close start and end times.' },
  ],
  need: 'A free RetroAchievements account and its Web API key',
  minutes: 2,
  about: 'Retro games played in an emulator signed in to RetroAchievements: how long you played each one, when you last played it, and your achievements.',
  notes: 'Time played and last played per game with its console, live "currently playing", and your achievements (names, icons, rarity and unlock times, which also date your history).',
  profile: {
    history: {
      update: 'periodic',         // the emulator reports every 2 minutes while a game runs
      lag_min: 2,
      last_played: 'end',
      single_title: true,
      complete_library: true,
    },
    presence: { interval_sec: 180, sync_after_sec: 600 },
  },
  capabilities: {
    lifetime: 'GetGameInfoAndUserProgress.UserTotalPlaytime (seconds, 1 request per game played since the last sync)',
    recent: null,
    last_played: 'GetUserRecentlyPlayedGames.LastPlayed (UTC)',
    first_played: null,
    play_count: null,
    per_device: 'console of each game',
    presence: 'GetUserSummary: last game and when the emulator last reported it',
    history_anchors: 'achievement unlock times; the day you joined RetroAchievements',
    achievements: 'GetGameInfoAndUserProgress (names, icons, unlock times, share of players)',
    rate_limit: 'none documented; Vestigo keeps to 1,000 requests an hour',
    limitations: [
      'Only play in an emulator signed in to RetroAchievements, in a game the site knows.',
      'Play from before the site kept sessions is its own estimate from your unlocks.',
      'RetroArch started from Steam is counted by Steam as well, as the game "RetroArch". Exclude that game to count the time once.',
      'A first import of many games takes a few syncs, a few minutes apart.',
    ],
  },

  /** The username alone, when the profile link was pasted. */
  cleanConfig: (config) => {
    const m = /retroachievements\.org\/user\/([^/?#\s]+)/i.exec(String(config.username ?? ''));
    let name = m?.[1];
    try { if (name) name = decodeURIComponent(name); } catch { /* as pasted */ }
    return name ? { ...config, username: name } : config;
  },

  async ask(account, ctx, method, params = {}, how = {}) {
    const q = new URLSearchParams({ y: account.config.api_key, u: account.state?.ulid || account.config.username, ...params });
    try {
      return await ctx.http(`${API}/API_${method}.php?${q}`, {}, how);
    } catch (err) {
      if (err.status === 401 || err.status === 403) throw new ProviderError('RetroAchievements turned down the Web API key. Copy it again from your settings page.', { status: err.status, auth: true, field: 'api_key' });
      throw err;
    }
  },

  /** Every game played, newest first: Map of id -> { title, console, icon, cover, last }. */
  async played(account, ctx) {
    const gap = spacer(GAP_MS);
    const games = new Map();
    for (let page = 0; ; page++) {
      if (page >= MAX_PAGES) throw new ProviderError('RetroAchievements kept sending more games than anyone has played. Your saved games are unchanged.');
      await gap();
      const list = await this.ask(account, ctx, 'GetUserRecentlyPlayedGames', { c: PAGE, o: page * PAGE });
      if (!Array.isArray(list) || list.some((g) => !/^[1-9]\d*$/.test(String(g?.GameID ?? '')))) {
        throw new ProviderError('RetroAchievements returned an incomplete game list. Your saved games are unchanged. Try syncing again later.');
      }
      for (const g of list) {
        const id = String(g.GameID);
        if (games.has(id)) continue; // (a game played during the read moves the others down a place)
        games.set(id, {
          title: raTitle(g.Title) || `Game ${id}`, console: raConsole(g.ConsoleName),
          icon: image(g.ImageIcon), cover: image(g.ImageBoxArt), last: raTime(g.LastPlayed),
        });
      }
      if (list.length < PAGE) return games;
    }
  },

  async fetchLibrary(account, ctx) {
    const cfg = account.config;
    if (!cfg.api_key || !cfg.username) throw new ProviderError('A RetroAchievements username and Web API key are required', { auth: true });
    const now = Date.now();
    const state = { ...account.state };
    if (state.username_input !== cfg.username) { state.ulid = undefined; state.profile_at = undefined; }
    // the day you joined bounds all inferred history; the profile is read again weekly
    if (!state.profile_at || now - state.profile_at > 7 * DAY) {
      let p;
      try { p = await this.ask({ config: cfg, state }, ctx, 'GetUserProfile'); } catch (err) {
        if (err.status !== 404 && (err.auth || !state.profile_at)) throw err;
        if (err.status !== 404) ctx.warn?.(`Profile lookup failed: ${err.message}`);
      }
      if (p?.User) {
        if (account.id && account.state?.ulid && p.ULID && text(p.ULID, 40) !== account.state.ulid) throw otherPlayer('RetroAchievements', 'username');
        Object.assign(state, {
          persona: p.User, avatar: image(p.UserPic), ulid: text(p.ULID, 40) ?? undefined,
          account_created_at: raTime(p.MemberSince) ?? state.account_created_at, profile_at: now, username_input: cfg.username,
        });
      } else if (!state.profile_at) throw new ProviderError(`RetroAchievements has no user called “${cfg.username}”`, { field: 'username' });
    }
    const me = { config: cfg, state };
    const games = await this.played(me, ctx);

    // games an earlier sync left for later, each with the sync its play counts from (null: the first import)
    const waiting = {
      ...account.state?.unsettled,
      ...Object.fromEntries((account.state?.deferred_titles || []).map((id) => [id, account.state.deferred_since?.[id] ?? null])),
    };
    const from = (id) => (id in waiting ? waiting[id] : account.last_sync_at ?? null);
    const unsettled = {};
    const failed = { ...(account.state?.failed || {}) };
    const deferred = [];
    const phone = !!ctx.onDevice?.();
    let budget = Math.min(!account.id ? PER_TEST : phone ? PER_SYNC_PHONE : PER_SYNC, Math.max(0, ctx.remainingBudget?.(PER_HOUR) ?? PER_HOUR));
    let untried = 0; // games left only because this read was small: the next one follows in minutes
    let quota = budget <= 0; // ... unless the hour's requests are used up
    const gap = spacer(GAP_MS);
    const items = [];
    for (const [id, g] of games) {
      const existing = ctx.getEntry(id);
      const meta = metaOf(existing);
      const ra = meta.ra || {};
      const base = {
        extId: id, title: g.title, lastPlayedAt: g.last, iconUrl: g.icon, coverUrl: g.cover,
        // (a bonus set is its own game on the site: its title groups it with the game it belongs to)
      };
      const known = existing && ra.last === g.last && !(id in waiting) && !(g.last && ra.at - g.last < SETTLES)
        && !(ra.read === false && now - ra.at > DAY); // (never read yet: asked again once a day)
      if (known) {
        items.push({ ...base, playtimeMin: existing.playtime_min, cachedPlaytime: true, meta });
        continue;
      }
      if (budget <= 0 || ctx.stopped?.() || (ctx.leftMs?.() ?? Infinity) < 5000) { untried++; deferred.push(id); continue; }
      await gap();
      let r = null;
      budget--;
      try {
        r = await this.ask(me, ctx, 'GetGameInfoAndUserProgress', { g: id }, { retries: 1, leftMs: ctx.leftMs });
        if (String(r?.ID ?? '') !== id) throw new ProviderError(`RetroAchievements returned no details for ${g.title}`);
        // (the site says 0 when it has none: a blank is a broken answer, never "0 minutes")
        if (!Number.isFinite(minutesValue(r.UserTotalPlaytime) ?? NaN)) throw new ProviderError(`RetroAchievements returned no time for ${g.title}`);
        delete failed[id];
        // (the same answer has its achievements, which are read right after a sync)
        ctx.cache?.set(keptKey(me, id), parseRaAchievements(r), KEPT_MS);
      } catch (err) {
        r = null;
        if (err.auth) throw err;
        if (err.rateLimited) { budget = 0; quota = true; deferred.push(id); continue; }
        if (err.outOfTime) { untried++; deferred.push(id); continue; }
        failed[id] = (failed[id] || 0) + 1;
        if (failed[id] < TRIES) { deferred.push(id); continue; }
        ctx.warn?.(`${g.title}: ${err.message}`);
        delete failed[id];
      }
      const minutes = r ? minutesValue(Math.floor(Number(r.UserTotalPlaytime) / 60)) : null;
      // a game started today whose time the site has not added up yet: ask again, never "0 minutes"
      if (r && !minutes && g.last && now - g.last < DAY && !existing) { unsettled[id] = from(id); continue; }
      const read = minutes != null || !!ra.read;
      const since = !existing && id in waiting ? waiting[id] : undefined;
      items.push({
        ...base,
        ...(minutes == null ? { playtimeMin: existing?.playtime_min ?? 0, cachedPlaytime: true } : { playtimeMin: minutes }),
        // left over from the first import, or listed without its time until now: history, not new play
        backfill: since === null || (!!existing && minutes != null && !ra.read),
        ...(since != null ? { windowFrom: since } : {}),
        meta: { ...meta, ...(g.console ? { device: g.console } : {}), ra: { last: g.last, at: now, read } },
      });
    }
    state.deferred_titles = deferred;
    state.deferred_since = Object.fromEntries(deferred.map((id) => [id, from(id)]));
    state.deferred_by = untried && !quota ? 'device' : null;
    state.unsettled = unsettled;
    state.failed = failed;
    const warning = deferred.length ? `${games.size - deferred.length} of ${games.size} games read. The rest follow in the next syncs.` : null;
    return { items, state, warning, complete: !deferred.length, info: { titles: games.size, deferred: deferred.length } };
  },

  async presence(account, ctx) {
    if (!account.state?.profile_at) return null;
    const p = await this.ask(account, ctx, 'GetUserSummary', { g: 0, a: 0 });
    if (!p?.User) return null;
    const at = raTime(p.RichPresenceMsgDate);
    const on = at != null && Math.abs(Date.now() - at) < PLAYING_MS && Number(p.LastGameID) > 0;
    const id = String(p.LastGameID);
    return { playing: on ? [{ extId: id, title: ctx.getEntry?.(id)?.title ?? null }] : [], online: on ? 'Online' : null };
  },

  /** One game's achievements, or null when it has none; throws what the request threw. */
  async readGame(account, e, ctx) {
    const r = await this.ask(account, ctx, 'GetGameInfoAndUserProgress', { g: e.ext_id }, { retries: 1 });
    // (an empty answer, or one for another game, says nothing about this one's)
    if (String(r?.ID ?? '') !== String(e.ext_id)) throw new ProviderError(`RetroAchievements returned no details for ${e.title}`);
    const list = parseRaAchievements(r);
    return list.length ? list : null;
  },

  /** Date history from before tracking by when achievements were unlocked. */
  async enrich(account, entries, ctx) {
    const { updates } = await this.achievements(account, entries, ctx, { maxCalls: 150 });
    return { updates: updates.map((u) => ({ ...u, anchors: (u.achievements || []).map((a) => a.unlocked_at).filter(Boolean) })) };
  },

  async achievements(account, entries, ctx, { maxCalls = 150 } = {}) {
    const gap = spacer(GAP_MS);
    const updates = [];
    let calls = Math.min(maxCalls, Math.max(0, ctx.remainingBudget?.(PER_HOUR) ?? PER_HOUR));
    for (const e of entries) {
      if (ctx.stopped?.()) break;
      // what the sync just read is used once: asked for again, it is read again
      const kept = ctx.cache?.get(keptKey(account, e.ext_id));
      if (kept?.value) {
        ctx.cache.set(keptKey(account, e.ext_id), null, 0);
        updates.push({ entryId: e.id, achievements: kept.value.length ? kept.value : null, done: true });
        continue;
      }
      if (calls-- <= 0) break;
      await gap();
      if (ctx.stopped?.()) break;
      try {
        updates.push({ entryId: e.id, achievements: await this.readGame(account, e, ctx), done: true });
      } catch (err) {
        if (err.auth || err.rateLimited) break;
        updates.push({ entryId: e.id, done: false, away: noAnswer(err) });
      }
    }
    return { updates };
  },
};
