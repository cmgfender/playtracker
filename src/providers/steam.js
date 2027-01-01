import { minutesValue } from '../util.js';
import { ProviderError, noAnswer, spacer } from './http.js';
import { text, percent, cached } from '../services/achievements.js';
import { STAYS_DAYS, steamDate } from '../services/upcoming.js';

// GetPlayerSummaries personastate
const PERSONA = ['Offline', 'Online', 'Busy', 'Away', 'Snooze', 'Looking to trade', 'Looking to play'];

const API = 'https://api.steampowered.com';
const STORE = 'https://store.steampowered.com/api';

function recentMinutes(game) {
  // Steam omits the counter when the game has no recent play. If it sent a
  // broken value instead, the two-week cutoff cannot be used to date the gap.
  if (!Object.hasOwn(game, 'playtime_2weeks')) return 0;
  const minutes = minutesValue(game.playtime_2weeks);
  return Number.isFinite(minutes) ? minutes : null;
}

function playedAt(seconds) {
  if (typeof seconds !== 'number' && !(typeof seconds === 'string' && /^\d+$/.test(seconds))) return null;
  const value=Number(seconds);
  return Number.isSafeInteger(value) && value > 31_536_000 && value < 10_000_000_000 ? value*1000 : null;
}

function parseReleaseDate(s) {
  if (!s) return null;
  const t = Date.parse(String(s).replace(/(\d+)(st|nd|rd|th)/, '$1'));
  return Number.isFinite(t) ? t : null;
}

const DAY = 86_400_000;

/**
 * When a store item came out: { release_at, early_at }, the first moment of each day here. release_at is
 * the date the store shows; early_at the day early access began, when that was before it (Steam keeps
 * showing the full release's date, and years of play can come before that). Null: not said, or not out.
 */
export function steamReleases(release) {
  if (!release || release.is_coming_soon) return null;
  const at = (seconds) => {
    const day = steamDate({ steam_release_date: seconds });
    if (!day) return undefined;
    const [y, m, d] = day.split('-').map(Number);
    return new Date(y, m - 1, d).getTime();
  };
  const out = at(release.steam_release_date);
  const early = at(release.original_steam_release_date);
  if (out === undefined && early === undefined) return null;
  return { release_at: out ?? early, early_at: early < out ? early : undefined };
}

/**
 * Achievement rows from the player's list (GetPlayerAchievements with l=english: unlock state and
 * time, names), the game's schema (GetSchemaForGame: full list, icons, hidden flag) and global
 * unlock percentages (GetGlobalAchievementPercentagesForApp). Each part may be missing; a whole
 * response or just its inner list is accepted.
 */
export function parseSteamAchievements(player, schema = null, percentages = null) {
  const list = (v, inner) => (Array.isArray(v) ? v : inner(v) || []);
  const mine = list(player, (v) => v?.playerstats?.achievements).filter((a) => a && a.apiname != null);
  const defs = list(schema, (v) => v?.game?.availableGameStats?.achievements).filter((d) => d && d.name != null);
  const pct = new Map(list(percentages, (v) => v?.achievementpercentages?.achievements).filter((x) => x && x.name != null).map((x) => [String(x.name), x.percent]));
  const byId = new Map(mine.map((a) => [String(a.apiname), a]));
  const def = new Map(defs.map((d) => [String(d.name), d]));
  // the schema's order (it lists every achievement), then any it doesn't know
  const ids = [...new Set([...def.keys(), ...byId.keys()])];
  return ids.map((id, i) => {
    const a = byId.get(id) || {};
    const d = def.get(id) || {};
    const unlocked = Number(a.achieved) === 1;
    // the player's English texts first: every read has them (the schema only the first)
    return {
      id,
      name: text(a.name) ?? text(d.displayName) ?? id,
      description: text(a.description) ?? text(d.description),
      icon_url: text(d.icon), icon_locked_url: text(d.icongray),
      unlocked, unlocked_at: unlocked && Number(a.unlocktime) > 0 ? Number(a.unlocktime) * 1000 : null,
      rarity: percent(pct.get(id)), points: null, grade: null,
      hidden: d.hidden == null ? null : Number(d.hidden) === 1, group: null, sort: i,
    };
  });
}

/** Steam keeps this player's achievements to itself ("Game details" is not Public): it says so for every game alike. */
const notPublic = (err) => err.status === 403 && /not public/i.test(err.message);
/**
 * This many games said so and none was read: then as many others are asked (showsAny), because the games
 * asked first can be a few marked as private on a public profile.
 */
export const PRIVATE_AFTER = 5;

/** Is this Steam's answer for a game? (Now and then it sends an empty one, which says nothing about its achievements.) */
const answered = (r) => !!r?.playerstats && typeof r.playerstats === 'object';

/** The parts of a schema reply achievements need (kept small: it is cached per app). */
function schemaAchievements(r) {
  const list = r?.game?.availableGameStats?.achievements;
  return Array.isArray(list) ? list.map((d) => ({ name: d.name, displayName: d.displayName, description: d.description, hidden: d.hidden, icon: d.icon, icongray: d.icongray })) : [];
}

export const steam = {
  id: 'steam',
  label: 'Steam',
  group: 'store',
  fields: [
    { key: 'api_key', label: 'Steam Web API key', type: 'password', required: true,
      steps: [
        'Open https://steamcommunity.com/dev/apikey and sign in to Steam.',
        'For the domain name, type anything (for example vestigo), agree, and choose Register.',
        'Copy the key it shows and paste it here.',
      ],
      help: 'Steam gives keys only to accounts that have bought something in the Steam store (at least 5 US dollars, or the same in your currency). A free or new account gets none.' },
    { key: 'steam_id', label: 'Your Steam profile (link, custom name or SteamID64)', type: 'text', required: true, placeholder: 'https://steamcommunity.com/id/yourname',
      help: 'Paste your profile link (in Steam: your name › Profile, then copy the address), your custom name, or your SteamID64. In Edit Profile › Privacy Settings, "My profile" and "Game details" must be Public.' },
    { key: 'presence', label: 'See when you start and stop playing', type: 'select', options: ['on', 'off'], required: false, help: 'Checks what you are playing every 2 minutes, so sessions get exact start and end times. Uses 720 of the 100,000 requests a day Steam allows your key.' },
  ],
  need: 'A free Steam Web API key and a public profile',
  minutes: 2,
  about: 'Every game you own and how long you played it, what you are playing right now, and your achievements.',
  notes: 'Lifetime + last-2-weeks minutes per game, last played time, per-device minutes (Windows/Mac/Linux/Steam Deck), live "currently playing", and your achievements (names, icons, rarity and unlock times, which also date your history).',
  profile: {
    history: {
      update: 'on-exit',          // playtime_forever is written when the game exits
      lag_min: 1,
      last_played: 'start',       // rtime_last_played is stamped at launch (auto-calibrated via presence)
      recent: { days: 14, strict: true }, // playtime_2weeks bounds how much of a delta is recent
      devices: ['windows', 'mac', 'linux', 'deck', 'offline'],
      offline_counter: 'offline', // playtime_disconnected grows when offline play is uploaded
      single_title: true,         // one game runs at a time per account
      complete_library: true,
    },
    presence: { interval_sec: 120, sync_after_sec: 90 },
  },
  capabilities: {
    lifetime: 'GetOwnedGames.playtime_forever (minutes)',
    recent: 'playtime_2weeks - minutes in the last 14 days',
    last_played: 'rtime_last_played (unix time)',
    first_played: 'ClientGetLastPlayedTimes.first_playtime, when Steam gives it to the key (undocumented)',
    monthly: 'GetUserYearInReview - minutes per game per month since 2022, for the key\'s own account (undocumented)',
    play_count: null,
    per_device: 'playtime_windows/mac/linux/deck_forever + playtime_disconnected (offline)',
    presence: 'GetPlayerSummaries.gameid while in-game',
    history_anchors: 'GetPlayerAchievements unlock times; store release date; account creation date',
    achievements: 'GetPlayerAchievements (unlocks, English names) + GetSchemaForGame (icons, hidden flag; cached per app) + GetGlobalAchievementPercentagesForApp (rarity)',
    rate_limit: '100,000 Web API calls per day per key; store API ~200 requests / 5 minutes',
    limitations: [
      'No session history, purchase date or "date added" - only lifetime totals, and hours per month from Steam\'s Year in Review.',
      'Playtime is written when a game exits; a game left running shows up on the sync after it closes.',
      'Offline play is reported when the client reconnects (tracked as playtime_disconnected).',
      'Private profiles / private "Game details" return no games; presence needs a public profile.',
      'Games borrowed through Steam Families are included once you have played them. Non-Steam shortcuts are not.',
      'Minute granularity.',
    ],
  },

  /** The key alone, when the whole line of Steam's key page was pasted ("Key: 0123…"). */
  cleanConfig: (config) => {
    const keys = String(config.api_key ?? '').match(/\b[0-9a-f]{32}\b/gi);
    return keys?.length === 1 ? { ...config, api_key: keys[0] } : config;
  },

  async resolveId(cfg, ctx) {
    let id = String(cfg.steam_id || '').trim();
    const m = id.match(/steamcommunity\.com\/(id|profiles)\/([^/?#]+)/i);
    if (m) id = m[2];
    if (/^\d{17}$/.test(id)) return id;
    const data = await ctx.http(`${API}/ISteamUser/ResolveVanityURL/v1/?key=${encodeURIComponent(cfg.api_key)}&vanityurl=${encodeURIComponent(id)}`);
    if (data?.response?.success !== 1) throw new ProviderError(`Steam has no profile called “${id}”. Open your Steam profile page, copy its address and paste that here`, { field: 'steam_id' });
    return data.response.steamid;
  },

  async summary(account, ctx, steamid) {
    const data = await ctx.http(`${API}/ISteamUser/GetPlayerSummaries/v2/?key=${encodeURIComponent(account.config.api_key)}&steamids=${steamid}`);
    const players = data?.response?.players;
    if (!Array.isArray(players)) return null;
    // A single legacy summary can omit its ID. Never guess among players.
    if (players.length === 1 && players[0]?.steamid == null) return players[0] || null;
    const matching = players.filter(p => p?.steamid != null && String(p.steamid) === String(steamid));
    return matching.length === 1 ? matching[0] : null;
  },

  async fetchLibrary(account, ctx) {
    const cfg = account.config;
    if (!cfg.api_key || !cfg.steam_id) throw new ProviderError('Steam API key and Steam ID are required', { auth: true });
    const state = { ...account.state };
    if (!state.steamid64 || state.steam_id_input !== cfg.steam_id) {
      state.steamid64 = await this.resolveId(cfg, ctx);
      state.steam_id_input = cfg.steam_id;
    }
    // Account creation date bounds all inferred history; refresh profile weekly.
    if (!(ctx.onDevice?.() && ctx.background?.()) && (!state.profile_at || Date.now() - state.profile_at > 7 * 86_400_000)) {
      try {
        const p = await this.summary(account, ctx, state.steamid64);
        if (p) {
          if (p.timecreated) state.account_created_at = p.timecreated * 1000;
          state.persona = p.personaname;
          state.avatar = p.avatarfull;
          state.public = p.communityvisibilitystate === 3;
        }
        state.profile_at = Date.now();
      } catch (err) { ctx.warn?.(`Profile lookup failed: ${err.message}`); }
    }
    const url = `${API}/IPlayerService/GetOwnedGames/v1/?key=${encodeURIComponent(cfg.api_key)}&steamid=${state.steamid64}&include_appinfo=1&include_played_free_games=1&skip_unvetted_apps=0&format=json`;
    const data = await ctx.http(url);
    const games = data?.response?.games;
    // A partial snapshot would mark titles missing and advance the phone's
    // last successful check. Steam sometimes omits the array for a zero count.
    const count = data?.response?.game_count;
    const incomplete = () => new ProviderError('Steam returned an incomplete game list. Your saved games are unchanged. Try syncing again later.');
    if (count !== undefined && !/^[0-9]+$/.test(String(count))) throw incomplete();
    if (!Array.isArray(games)) {
      // an account with no games answers { game_count: 0 }: an empty library, not an error
      if (Number(count) === 0 && games == null) return { items: [], state };
      // a public profile that lists nothing is Steam having a moment (it sometimes answers an empty
      // reply), not a privacy setting; a private one is the privacy setting (the key and id were accepted)
      if (state.public === true) throw new ProviderError('Steam listed no games this time, though your profile is public. If your library is not empty, check that "Game details" privacy is Public too; it is tried again on the next sync.');
      throw new ProviderError('Steam returned no games. Make sure your profile and "Game details" privacy are set to Public.');
    }
    const ids = new Set();
    for (const g of games) {
      const id = String(g?.appid ?? '');
      if (!/^[1-9][0-9]*$/.test(id) || ids.has(id)) throw incomplete();
      ids.add(id);
    }
    if (count !== undefined && Number(count) !== games.length) throw incomplete();
    const row = (g) => ({
      extId: String(g.appid),
      title: g.name || `App ${g.appid}`,
      playtimeMin: minutesValue(g.playtime_forever),
      recentMin: recentMinutes(g),
      recentWindowDays: 14,
      // games last played before Steam kept the date report 1 Jan 1970 + a day: no date
      lastPlayedAt: playedAt(g.rtime_last_played),
      iconUrl: g.img_icon_url ? `https://media.steampowered.com/steamcommunity/public/images/apps/${g.appid}/${g.img_icon_url}.jpg` : null,
      // newer apps keep their art under hashed paths (resolved once via resolveCovers)
      coverUrl: account.state.covers?.[g.appid] || `https://cdn.cloudflare.steamstatic.com/steam/apps/${g.appid}/library_600x900.jpg`,
      devices: {
        windows: minutesValue(g.playtime_windows_forever) || 0, mac: minutesValue(g.playtime_mac_forever) || 0, linux: minutesValue(g.playtime_linux_forever) || 0,
        deck: minutesValue(g.playtime_deck_forever) || 0, offline: minutesValue(g.playtime_disconnected) || 0,
      },
      meta: {
        header: `https://cdn.cloudflare.steamstatic.com/steam/apps/${g.appid}/header.jpg`,
        store: `https://store.steampowered.com/app/${g.appid}`,
        has_stats: !!g.has_community_visible_stats,
      },
    });
    const items = games.map(row);
    items.push(...await this.sharedGames(account, ctx, state, url, ids, row));
    return { items, state };
  },

  /**
   * Games played through Steam Families without owning them: what the same list holds only when asked
   * for family licenses too. Unplayed ones are the family's, not yours, so they stay out. Without an
   * answer the ones already here stay as they were, and so does the sync. Asked at every sync once
   * there is one, and once a day until then.
   */
  async sharedGames(account, ctx, state, url, own, row) {
    const before = (state.shared || []).filter((id) => !own.has(id));
    let games = null;
    const due = before.length || !(Date.now() - state.shared_at < DAY);
    if (due && !ctx.onDevice?.()) {
      try {
        const r = (await ctx.http(`${url}&include_family_licenses=1`, {}, { retries: 1 }))?.response;
        // (a list without your own games is not the whole one)
        const listed = new Set((Array.isArray(r?.games) ? r.games : []).map((g) => String(g?.appid ?? '')));
        if (listed.size && [...own].every((id) => listed.has(id)) && (r.game_count === undefined || Number(r.game_count) === r.games.length)) games = r.games;
      } catch (err) { ctx.warn?.(`Family sharing: ${err.message}`); }
    }
    const items = []; const seen = new Set(own);
    for (const g of games || []) {
      const id = String(g?.appid ?? '');
      if (!/^[1-9][0-9]*$/.test(id) || seen.has(id) || !(minutesValue(g.playtime_forever) > 0)) continue;
      seen.add(id);
      const it = row(g);
      // (the first read finds play from any time before it: history, not play since the last sync)
      items.push({ ...it, meta: { ...it.meta, shared: true }, ...(!state.shared && !ctx.getEntry?.(id) ? { backfill: true } : {}) });
    }
    // (one that is no longer shared, or was not answered for, keeps its hours)
    for (const id of before) {
      const e = seen.has(id) ? null : ctx.getEntry?.(id);
      if (e) items.push({ extId: id, title: e.title, playtimeMin: e.playtime_min, cachedPlaytime: true, lastPlayedAt: e.last_played_at, iconUrl: e.icon_url, coverUrl: e.cover_url, meta: JSON.parse(e.meta || '{}') });
    }
    if (games) Object.assign(state, { shared: items.map((it) => it.extId), shared_at: Date.now() });
    return items;
  },

  /**
   * When each game was first started: Map of appid (text) to { first, last }, in ms. This list
   * (ClientGetLastPlayedTimes) is what the Steam app itself reads. It is not documented, it always
   * answers for the key's own account and names nobody, so the caller checks whose it is.
   */
  async firstPlays(account, ctx) {
    const r = await ctx.http(`${API}/IPlayerService/ClientGetLastPlayedTimes/v1/?key=${encodeURIComponent(account.config.api_key)}&min_last_played=0`, {}, { retries: 0 });
    const at = (v) => (Number(v) > 31_536_000 ? Number(v) * 1000 : null);
    const out = new Map();
    for (const g of Array.isArray(r?.response?.games) ? r.response.games : []) {
      if (g?.appid != null) out.set(String(g.appid), { first: at(g.first_playtime), last: at(g.last_playtime) });
    }
    return out;
  },

  monthsSince: 2022, // Steam's first Year in Review

  /**
   * How long each game was played in each month of a year: Map of appid (text) to { 'YYYY-MM': minutes }.
   * This is Steam's Year in Review (GetUserYearInReview), which is not documented. It answers only for
   * the key's own account, with nothing where Steam has no review of that year or it is not to be
   * shared: null then, and for an answer about anyone else.
   */
  async monthlyHours(account, ctx, year) {
    const id = account.state.steamid64;
    if (!id) return null;
    const r = await ctx.http(`${API}/ISaleFeatureService/GetUserYearInReview/v1/?key=${encodeURIComponent(account.config.api_key)}&steamid=${id}&year=${year}`, {}, { retries: 0, timeoutMs: 60_000 });
    const stats = r?.response?.stats;
    const said = stats?.playtime_stats;
    if (!said || Number(stats.year) !== year || (stats.account_id != null && BigInt.asUintN(32, BigInt(id)) !== BigInt(Number(stats.account_id) || 0))) return null;
    const out = new Map();
    const list = (v) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []);
    const put = (appid, month, seconds) => {
      const t = Number(month); const s = Number(seconds);
      if (!/^[1-9][0-9]*$/.test(String(appid)) || !(t > 0) || !(s >= 30) || s > 31 * 86_400) return;
      // (a month begins at midnight somewhere: half a day on, it is that month everywhere)
      const d = new Date((t + 43_200) * 1000);
      if (d.getUTCFullYear() !== year) return;
      const key = `${year}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
      const of = out.get(String(appid)) || {};
      of[key] = Math.max(of[key] || 0, Math.round(s / 60));
      out.set(String(appid), of);
    };
    // (each game with its months, or each month with its games: both have been seen)
    for (const g of list(said.games)) for (const m of list(g.months)) put(g.appid, m.rtime_month, m.stats?.total_playtime_seconds);
    for (const m of list(said.months)) for (const g of list(m.appid)) put(g.appid, m.rtime_month, g.stats?.total_playtime_seconds);
    return out;
  },

  async presence(account, ctx) {
    const id = account.state.steamid64;
    if (!id) return null;
    const p = await this.summary(account, ctx, id);
    if (!p) return null;
    if (p.communityvisibilitystate !== 3) return { playing: [], unavailable: 'Profile is private - presence unavailable' };
    const playing = p.gameid ? [{ extId: String(p.gameid), title: p.gameextrainfo || null }] : [];
    return { playing, online: PERSONA[p.personastate] ?? null, seen: playing.map((g) => ({ id: g.extId, name: g.title })) };
  },

  /**
   * Real cover art paths from the store (IStoreBrowseService/GetItems, 100 apps per request).
   * Older apps live at the classic library_600x900.jpg path; newer ones only under a hashed
   * path, and some have no portrait capsule at all (then the header image is used).
   * Returns { appid: url } for apps whose art is NOT at the classic path.
   */
  async resolveCovers(account, appids, ctx, { maxCalls = 10 } = {}) {
    const out = {};
    const checked = [];
    for (let i = 0; i < appids.length && i / 100 < maxCalls; i += 100) {
      if (ctx.stopped?.()) break;
      const ids = appids.slice(i, i + 100);
      const input = { ids: ids.map((appid) => ({ appid: Number(appid) })), context: { language: 'english', country_code: 'US' }, data_request: { include_assets: true } };
      let r;
      try {
        r = await ctx.http(`${API}/IStoreBrowseService/GetItems/v1/?input_json=${encodeURIComponent(JSON.stringify(input))}`, {}, { retries: 1 });
      } catch (err) {
        ctx.warn?.(`Steam cover lookup: ${err.message}`);
        break;
      }
      for (const it of r?.response?.store_items || []) {
        const a = it.assets;
        if (!a?.asset_url_format) continue;
        const file = a.library_capsule || a.header;
        if (!file) continue;
        const url = `https://shared.cloudflare.steamstatic.com/store_item_assets/${a.asset_url_format.replace('${FILENAME}', file)}`;
        // classic = the classic file in the classic directory (a hashed directory is not, whatever the file is called)
        const appid = it.appid ?? it.id;
        const classicPath = a.asset_url_format.replace(/\?.*$/, '') === `steam/apps/${appid}/\${FILENAME}`;
        if (!(classicPath && file === 'library_600x900.jpg')) out[appid] = url;
      }
      checked.push(...ids);
    }
    return { covers: out, checked };
  },

  /**
   * The wishlist (IWishlistService/GetWishlist), and what on it is still to come: { total, games: [{ id,
   * title, on }] }, `on` as upcoming.js keeps dates. A private wishlist reads as an empty one: Steam
   * answers both alike. A reply that stops half way throws, so the last whole one stays.
   */
  async wishlist(account, ctx, { now = Date.now() } = {}) {
    const key = encodeURIComponent(account.config.api_key);
    const r = await ctx.http(`${API}/IWishlistService/GetWishlist/v1/?key=${key}&steamid=${account.state.steamid64}`, {}, { retries: 1 });
    if (!r?.response || typeof r.response !== 'object') throw new ProviderError('Steam returned no wishlist');
    const ids = [...new Set((Array.isArray(r.response.items) ? r.response.items : []).map((x) => Number(x?.appid)).filter((x) => Number.isSafeInteger(x) && x > 0))];
    const games = [];
    for (let i = 0; i < ids.length; i += 100) {
      if (ctx.stopped?.()) return null;
      const input = { ids: ids.slice(i, i + 100).map((appid) => ({ appid })), context: { language: 'english', country_code: 'US' }, data_request: { include_release: true } };
      const page = await ctx.http(`${API}/IStoreBrowseService/GetItems/v1/?key=${key}&input_json=${encodeURIComponent(JSON.stringify(input))}`, {}, { retries: 1 });
      if (!Array.isArray(page?.response?.store_items)) throw new ProviderError('Steam returned no details for the wishlist');
      for (const it of page.response.store_items) {
        const title = text(it?.name);
        const id = Number(it?.appid ?? it?.id);
        if (!title || !it.release || !ids.includes(id)) continue;
        const out = !it.release.is_coming_soon;
        if (out && !(Number(it.release.steam_release_date) * 1000 > now - STAYS_DAYS * DAY)) continue;
        games.push({ id, title: title.slice(0, 200), on: steamDate(it.release) });
      }
    }
    return { total: ids.length, games };
  },

  /**
   * Release dates (IStoreBrowseService/GetItems, 100 apps per request): Map of appid (text) to
   * { release_at, early_at }, with only the apps Steam gave a date for. Throws when Steam does not answer.
   */
  async releases(appids, ctx) {
    const out = new Map();
    const ids = appids.map(Number).filter((id) => Number.isSafeInteger(id) && id > 0);
    for (let i = 0; i < ids.length; i += 100) {
      if (ctx.stopped?.()) break;
      const input = { ids: ids.slice(i, i + 100).map((appid) => ({ appid })), context: { language: 'english', country_code: 'US' }, data_request: { include_release: true } };
      const r = await ctx.http(`${API}/IStoreBrowseService/GetItems/v1/?input_json=${encodeURIComponent(JSON.stringify(input))}`, {}, { retries: 1 });
      if (!Array.isArray(r?.response?.store_items)) throw new ProviderError('Steam returned no release dates');
      for (const it of r.response.store_items) {
        const dates = steamReleases(it?.release);
        if (dates) out.set(String(it.appid ?? it.id), dates);
      }
    }
    return out;
  },

  /**
   * Date pre-tracking history: achievement unlock times (when play actually happened) and
   * store release dates (lower bound). Largest histories first; spaced to respect limits.
   * The dates come 100 titles at a time; only a title missing there is asked of the store itself,
   * which allows one request every 1.6 seconds.
   */
  async enrich(account, entries, ctx) {
    const key = encodeURIComponent(account.config.api_key);
    const steamid = account.state.steamid64;
    const apiGap = spacer(250);
    const storeGap = spacer(1600);
    const updates = [];
    let calls = 0;
    // schema / rarity lookups (at most 2 per title) are capped on their own: the dating calls keep
    // their pace, and every title of a run (at most 400 asked) gets its details
    const details = { calls: 0, max: 800 };
    let dates = null;
    // private "Game details": nothing is known about any game's achievements, so none is stored as having
    // none. Release dates are still read; sync.js dates everything again once Steam answers (ach_private)
    const refused = []; let answers = 0; let hidden = false;
    for (const [i, e] of entries.entries()) {
      if (ctx.stopped?.()) break;
      if (i % 100 === 0) {
        // (no answer: each title is asked of the store instead)
        dates = await this.releases(entries.slice(i, i + 100).map((x) => x.ext_id), ctx).catch(() => null);
        if (ctx.stopped?.()) break;
      }
      const u = { entryId: e.id, anchors: [], release_at: undefined, done: true };
      const meta = JSON.parse(e.meta || '{}');
      if (meta.has_stats === false) u.achievements = null; // no stats, no achievements
      if (hidden && meta.has_stats !== false) u.away = 'private';
      else if (meta.has_stats !== false && steamid && calls < 400) {
        await apiGap();
        if (ctx.stopped?.()) break;
        calls++;
        let r = null;
        try {
          r = await ctx.http(`${API}/ISteamUserStats/GetPlayerAchievements/v1/?key=${key}&steamid=${steamid}&appid=${e.ext_id}&l=english`, {}, { retries: 1 });
          if (!answered(r)) { r = null; u.done = false; u.away = true; } else answers++;
          for (const a of r?.playerstats?.achievements || []) if (a.achieved && a.unlocktime > 0) u.anchors.push(a.unlocktime * 1000);
        } catch (err) {
          // a rejected key says nothing about the game: stop, and leave every title to read again
          if (err.badKey) { u.done = false; updates.push(u); break; }
          // neither does Steam's network turning every request away for a while
          if (err.blocked || err.rateLimited) { u.done = false; u.away = 'all'; updates.push(u); break; }
          // 400/403 = game has no stats or stats are private: nothing to learn, not an error
          if (!(err.status === 400 || err.status === 403)) { u.done = false; u.away = noAnswer(err); ctx.warn?.(`Achievements for ${e.title}: ${err.message}`); } else u.achievements = null;
          if (notPublic(err)) refused.push(u);
          if (!answers && refused.length >= PRIVATE_AFTER) {
            const shows = await this.showsAny(account, entries.slice(0, i + 1).map((x) => x.id), ctx, apiGap);
            if (shows) answers++; // a public profile: these games alone are private
            else {
              for (const x of refused) { delete x.achievements; x.away = 'private'; x.done = shows === false; }
              if (shows === null) { updates.push(u); break; } // not known: the same titles again next time
              hidden = true;
            }
          }
        }
        if (r) u.achievements = await this.achievementDetails(account, e, r, ctx, apiGap, details);
      }
      u.releases = !!dates; // (read whole: nothing earlier is left to ask for)
      const known = dates?.get(String(e.ext_id));
      if (known) Object.assign(u, known);
      else if (calls < 400) {
        if (ctx.stopped?.()) break;
        await storeGap();
        if (ctx.stopped?.()) break;
        try {
          const r = await ctx.http(`${STORE}/appdetails?appids=${e.ext_id}&filters=release_date`, {}, { retries: 1 });
          const rd = r?.[e.ext_id]?.data?.release_date;
          if (rd && !rd.coming_soon) u.release_at = parseReleaseDate(rd.date) ?? undefined;
        } catch (err) {
          if (err.rateLimited) { u.done = false; updates.push(u); break; }
        }
      }
      updates.push(u);
    }
    return { updates, ...(hidden ? { state: { ach_private: Date.now() } } : {}) };
  },

  /**
   * Complete one title's achievements from its GetPlayerAchievements reply: the schema (icons,
   * hidden flag, the full list) only while stored rows lack it, and global rarity - both cached
   * per app for a day (a failed lookup for an hour). Lookups that fail are skipped quietly (games
   * without stats answer errors or empty lists); `budget` caps them per run.
   */
  async achievementDetails(account, e, player, ctx, gap, budget = { calls: 0, max: Infinity }) {
    const list = player?.playerstats?.achievements;
    if (!Array.isArray(list) || !list.length) return []; // read: this game has none
    const appid = encodeURIComponent(e.ext_id);
    const lookup = async (url) => {
      if (budget.calls >= budget.max || ctx.stopped?.()) throw Object.assign(new Error('no budget left in this run'), { skipped: true });
      await gap();
      if (ctx.stopped?.()) throw Object.assign(new Error('lookup paused'), { skipped: true });
      budget.calls++;
      return ctx.http(url, {}, { retries: 0 });
    };
    const known = new Map((ctx.knownAchievements?.(e.id) || []).map((k) => [k.ach_id, k]));
    const schema = list.some((a) => !known.get(String(a.apiname))?.iconed)
      ? await cached(ctx.cache, `steam:schema:${e.ext_id}`, DAY, async () => schemaAchievements(await lookup(`${API}/ISteamUserStats/GetSchemaForGame/v2/?key=${encodeURIComponent(account.config.api_key)}&appid=${appid}&l=english`)))
      : null;
    const rarity = await cached(ctx.cache, `steam:rarity:${e.ext_id}`, DAY, async () => {
      const r = await lookup(`${API}/ISteamUserStats/GetGlobalAchievementPercentagesForApp/v2/?gameid=${appid}`);
      return (r?.achievementpercentages?.achievements || []).map((x) => ({ name: x.name, percent: x.percent }));
    });
    return parseSteamAchievements(list, schema, rarity);
  },

  /**
   * Does Steam show this player's achievements for any other game than those that were refused? True or
   * false; null when Steam did not say (no answer, turned away).
   */
  async showsAny(account, refused, ctx, gap) {
    for (const appid of ctx.otherTitles?.(refused, PRIVATE_AFTER) || []) {
      await gap();
      if (ctx.stopped?.()) return null;
      try {
        const r = await ctx.http(`${API}/ISteamUserStats/GetPlayerAchievements/v1/?key=${encodeURIComponent(account.config.api_key)}&steamid=${account.state.steamid64}&appid=${encodeURIComponent(appid)}&l=english`, {}, { retries: 1 });
        if (!answered(r)) return null;
        return true;
      } catch (err) {
        // (400: a game without stats says nothing either way)
        if (!notPublic(err) && err.status !== 400) return null;
      }
    }
    return false;
  },

  /**
   * Read titles' achievements again (played since they were read, or never read): one
   * GetPlayerAchievements call per title plus the cached schema / rarity lookups, spaced like
   * enrichment, at most `maxCalls` requests.
   */
  async achievements(account, entries, ctx, { maxCalls = 400 } = {}) {
    const key = encodeURIComponent(account.config.api_key);
    const steamid = account.state.steamid64;
    if (!steamid) return { updates: [] };
    const gap = spacer(250);
    const updates = [];
    const details = { calls: 0, max: maxCalls };
    let calls = 0;
    const refused = []; let answers = 0;
    const was = account.state.ach_private;
    for (const e of entries) {
      // a title takes up to 3 requests: never start one the budget can't finish
      if (ctx.stopped?.() || calls + details.calls + 3 > maxCalls) break;
      if (JSON.parse(e.meta || '{}').has_stats === false) { updates.push({ entryId: e.id, achievements: null, done: true }); continue; }
      await gap();
      if (ctx.stopped?.()) break;
      calls++;
      let r;
      try {
        r = await ctx.http(`${API}/ISteamUserStats/GetPlayerAchievements/v1/?key=${key}&steamid=${steamid}&appid=${e.ext_id}&l=english`, {}, { retries: 1 });
      } catch (err) {
        if (err.badKey || err.rateLimited || err.status === 401) break;
        if (err.blocked) { updates.push({ entryId: e.id, done: false, away: 'all' }); break; }
        if (err.status === 400 || err.status === 403) {
          const u = { entryId: e.id, achievements: null, done: true };
          updates.push(u);
          if (notPublic(err)) refused.push(u);
          if (!answers && refused.length >= PRIVATE_AFTER) {
            const shows = await this.showsAny(account, updates.map((x) => x.entryId), ctx, gap);
            if (shows) { answers++; continue; } // a public profile: these games alone are private
            for (const x of refused) { delete x.achievements; x.done = false; x.away = 'private'; }
            return { updates, ...(was || shows === null ? {} : { state: { ach_private: Date.now() } }) };
          }
          continue;
        }
        updates.push({ entryId: e.id, done: false, away: noAnswer(err) });
        continue;
      }
      if (!answered(r)) { updates.push({ entryId: e.id, done: false, away: true }); continue; }
      answers++;
      details.max = maxCalls - calls;
      const achievements = await this.achievementDetails(account, e, r, ctx, gap, details);
      if (ctx.stopped?.()) break;
      updates.push({ entryId: e.id, achievements, done: true });
    }
    return { updates, ...(was && answers ? { state: { ach_private: 0 } } : {}) };
  },
};
