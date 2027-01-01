import { ProviderError, httpError, noAnswer, spacer } from './http.js';
import { text, percent, unlockTime } from '../services/achievements.js';
import { BRAND } from '../brand.js';
import { minutesValue } from '../util.js';
import { otherPlayer } from './serveruser.js';

// Same public client used by the PlayStation App (and the psn-api project).
const AUTH_BASE = 'https://ca.account.sony.com/api/authz/v3/oauth';
const CLIENT_ID = '09515159-7237-4370-9b40-3806e67c0891';
const BASIC = 'MDk1MTUxNTktNzIzNy00MzcwLTliNDAtMzgwNmU2N2MwODkxOnVjUGprYTV0bnRCMktxc1A=';
const REDIRECT = 'com.scee.psxandroid.scecompcall://redirect';
const SCOPE = 'psn:mobile.v2.core psn:clientapp';
const M = 'https://m.np.playstation.com/api';
const DAY = 86_400_000;

/** Parse ISO-8601 durations like "PT228H56M33S" / "P1DT2H" into whole minutes. */
export function parseDuration(iso, fallback = 0) {
  if (typeof iso !== 'string' || iso.endsWith('T')) return fallback;
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/.exec(iso);
  if (!m || !m.slice(1).some(Boolean)) return fallback;
  const [, d = 0, h = 0, min = 0, s = 0] = m;
  const value = minutesValue(Number(d) * 1440 + Number(h) * 60 + Number(min) + Number(s) / 60);
  return Number.isFinite(value) ? value : fallback;
}

/** A PS5 game's key art and logo from its concept's images, for the Apple TV's backdrops: { hero?, logo? }. */
function psnArt(images) {
  if (!Array.isArray(images)) return {};
  const of = (...types) => types.map((t) => images.find((i) => i?.type === t && typeof i.url === 'string')?.url).find(Boolean);
  const hero = of('BACKGROUND', 'GAMEHUB_COVER_ART', 'FOUR_BY_THREE_BANNER');
  const logo = of('LOGO');
  return { ...(hero ? { hero } : {}), ...(logo ? { logo } : {}) };
}

/** The game's own cover, else its icon. (Pictures that are not a link are left out: they are a fault in the reply, not a reason to stop.) */
function psnCover(t) {
  const images = Array.isArray(t.concept?.media?.images) ? t.concept.media.images : [];
  const master = images.find((i) => i?.type === 'MASTER' && typeof i.url === 'string')?.url;
  return master || (typeof t.imageUrl === 'string' ? t.imageUrl : null) || null;
}

function jwtClaims(token) {
  try { return JSON.parse(Buffer.from(String(token).split('.')[1], 'base64url').toString('utf8')); } catch { return {}; }
}

async function tokenRequest(ctx, body, prior, retries = 1) {
  const data = await ctx.http(`${AUTH_BASE}/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: `Basic ${BASIC}` },
    body: new URLSearchParams(body).toString(),
  }, { retries });
  if (typeof data?.access_token !== 'string' || !data.access_token.trim() ||
      !Number.isFinite(Number(data.expires_in)) || Number(data.expires_in) <= 0) {
    throw new ProviderError('PlayStation could not renew the sign-in this time. Try syncing again later.');
  }
  const now = Date.now();
  // A renewal can extend access without rotating the refresh token. Do
  // not delete the old one or invent a later expiry for it in that case.
  const rotated = typeof data.refresh_token === 'string' && !!data.refresh_token.trim();
  return {
    access_token: data.access_token,
    // (Sony gives an hour: a reply saying far longer would keep a token Sony has dropped for good)
    access_expires_at: now + (Math.min(Number(data.expires_in), 86_400) - 60) * 1000,
    refresh_token: rotated ? data.refresh_token : prior?.refresh_token,
    refresh_expires_at: rotated ? now + ((data.refresh_token_expires_in || 5_184_000) - 60) * 1000 : prior?.refresh_expires_at,
  };
}

async function exchangeNpsso(ctx, npsso, again = true) {
  const params = new URLSearchParams({ access_type: 'offline', client_id: CLIENT_ID, redirect_uri: REDIRECT, response_type: 'code', scope: SCOPE });
  const res = await ctx.http(`${AUTH_BASE}/authorize?${params}`, { headers: { Cookie: `npsso=${npsso}` }, redirect: 'manual', raw: true }, { retries: 1 });
  // Sony busy or down is no verdict on the pasted token: say so, and try again on the next sync
  if (res.status === 429 || res.status >= 500) {
    throw new ProviderError(`PlayStation Network did not answer the sign-in this time (${res.status}). It is tried again on the next sync.`, { status: res.status, rateLimited: res.status === 429 });
  }
  // a page in place of the redirect (a network's block, an error page) is no verdict on the token either
  const redirected = res.status >= 300 && res.status < 400;
  if (res.status === 403) throw httpError(new URL(AUTH_BASE).host, 403, await res.text().catch(() => ''), res.headers.get('content-type') || '');
  if (!redirected && res.status !== 400 && res.status !== 401) {
    throw new ProviderError(`PlayStation Network sent an unexpected answer to the sign-in (${res.status}). It is tried again on the next sync.`, { status: res.status });
  }
  const loc = res.headers.get('location') || '';
  const code = new URL(loc, 'https://x.invalid').searchParams.get('code');
  if (!code) throw new ProviderError('PSN rejected the NPSSO token. Sign in at playstation.com, then copy a fresh "npsso" from https://ca.account.sony.com/api/v1/ssocookie', { auth: true, field: 'npsso' });
  // a sign-in code is good for one exchange: one that went unanswered is not sent again, a new one is asked for
  try {
    return await tokenRequest(ctx, { code, redirect_uri: REDIRECT, grant_type: 'authorization_code', token_format: 'jwt' }, undefined, 0);
  } catch (err) {
    if (again && noAnswer(err)) return exchangeNpsso(ctx, npsso, false);
    throw err;
  }
}

/** The player a token signs in, or null when it doesn't say. */
function playerIn(token) {
  const claims = jwtClaims(token);
  const id = String(claims.sub ?? claims.account_id ?? '');
  return /^\d+$/.test(id) ? id : null;
}

/** With several accounts here, the player's online ID tells them apart. Nice to have: a sync never fails on it. */
async function nameOf(state, ctx) {
  if (state.persona || !state.account_id || !ctx.several?.() || ctx.background?.()) return;
  try {
    const me = await ctx.http(`${M}/userProfile/v1/internal/users/${state.account_id}/profiles`, { headers: { Authorization: `Bearer ${state.access_token}` } }, { retries: 0 });
    const name = text(me?.onlineId, 40);
    if (name) state.persona = name;
  } catch { /* it is asked again at the next sync */ }
}

/** A sign-in for this account. Another person's is refused: their totals would be taken for play. */
async function getToken(account, ctx) {
  const tok = await signIn(account, ctx);
  const was = account.state?.account_id;
  const now = playerIn(tok.access_token);
  if (was && now && String(was) !== now) throw otherPlayer('PlayStation', 'npsso');
  return tok;
}

async function signIn(account, ctx) {
  const s = account.state || {};
  const now = Date.now();
  // the token fields only: callers return them as the account's new state, and the rest of it may
  // have changed meanwhile (a long enrichment) - handing the whole old state back would undo that
  if (s.access_token && s.access_expires_at > now) return { access_token: s.access_token, access_expires_at: s.access_expires_at, refresh_token: s.refresh_token, refresh_expires_at: s.refresh_expires_at };
  const renew = () => renewToken(account, ctx, s, now);
  return ctx.renewSignIn ? ctx.renewSignIn(renew) : renew();
}

async function renewToken(account, ctx, s, now) {
  // a renewed token is stored at once: Sony issues a new refresh token with it, and a sync that
  // fails after renewing (a game list answering 500) must not lose it - once the NPSSO has
  // expired too, it is the only way back in
  const keep = (tok) => { ctx.keepState?.(tok); return tok; };
  if (s.refresh_token && s.refresh_expires_at > now) {
    try {
      return keep(await tokenRequest(ctx, { refresh_token: s.refresh_token, grant_type: 'refresh_token', token_format: 'jwt', scope: SCOPE }, s));
    } catch (err) {
      // only a refused refresh (400 invalid_grant, 401) is a reason to sign in with the pasted token
      // again: an outage or a network error is tried again on the next sync. Falling back then
      // swapped a passing hiccup for "PSN rejected the NPSSO token" once the pasted one had expired
      if (!refusedRefresh(err)) throw err;
      ctx.warn?.(`PSN token refresh failed, falling back to NPSSO: ${err.message}`);
    }
  }
  const npsso = readNpsso(account.config.npsso);
  if (!npsso) throw new ProviderError('An NPSSO token is required', { auth: true });
  return keep(await exchangeNpsso(ctx, npsso));
}

/** Sony turned the refresh token down (rather than failing to answer). */
const refusedRefresh = (err) => err?.status === 400 || err?.status === 401 || (err?.auth && !err?.blocked);

/**
 * The NPSSO from what was pasted: the 64 characters themselves, or the whole page
 * ca.account.sony.com/api/v1/ssocookie shows ({"npsso":"…"}), with or without its quotes.
 */
export function readNpsso(v) {
  const s = String(v ?? '').trim();
  const m = /"?npsso"?\s*[:=]\s*"?([A-Za-z0-9_-]{20,})/i.exec(s);
  return (m ? m[1] : s.replace(/^"+|"+$/g, '')).trim();
}

/** Earned-trophy timestamps from a trophies payload. */
export function earnedTimes(payload) {
  const out = [];
  for (const t of payload?.trophies || []) {
    if (!t.earned || !t.earnedDateTime) continue;
    const ms = Date.parse(t.earnedDateTime);
    if (Number.isFinite(ms) && ms > Date.UTC(2008, 6, 1)) out.push(ms);
  }
  return out;
}

/**
 * Trophy rows of one trophy set, from the player's earned list (trophyId, earned, earnedDateTime,
 * trophyType, trophyEarnedRate = % of players, trophyHidden) and the set's own list (trophyName,
 * trophyDetail, trophyIconUrl, trophyGroupId); either may be missing. Ids are
 * '<npCommunicationId>:<trophyId>' - a title can have two sets. `order` offsets the second set.
 */
export function parsePsnTrophies(earned, list, setId, order = 0) {
  const trophies = (v) => (Array.isArray(v) ? v : v?.trophies || []).filter((t) => t && t.trophyId != null);
  const mine = new Map(trophies(earned).map((t) => [String(t.trophyId), t]));
  const defs = new Map(trophies(list).map((t) => [String(t.trophyId), t]));
  return [...new Set([...defs.keys(), ...mine.keys()])].map((id, i) => {
    const t = mine.get(id) || {};
    const d = defs.get(id) || {};
    const pick = (k) => d[k] ?? t[k];
    const unlocked = t.earned === true;
    return {
      id: `${setId}:${id}`, name: text(pick('trophyName')), description: text(pick('trophyDetail')),
      icon_url: text(pick('trophyIconUrl')), icon_locked_url: null,
      unlocked, unlocked_at: unlocked ? unlockTime(t.earnedDateTime) : null,
      rarity: percent(t.trophyEarnedRate ?? d.trophyEarnedRate), points: null, grade: text(pick('trophyType'))?.toLowerCase() ?? null,
      hidden: pick('trophyHidden') == null ? null : !!pick('trophyHidden'), group: text(pick('trophyGroupId')), sort: order + i,
    };
  });
}

// An explicit empty array means no sets. A missing or malformed answer
// must stay retryable, even when other titles in the batch were answered.
/** A trophy set's own id. A PS3 or Vita game is kept under it: Sony lists no title id for those. */
const SET_ID = /^NPWR\d+_\d+$/;
/** The console a trophy set is for, when it is one Sony keeps no play time for, or null. */
function olderConsole(platforms) {
  const on = String(platforms ?? '').toUpperCase().split(',').map((p) => p.trim());
  // (a set shared with the PS4 or PS5 can be a game that is in the list of those)
  if (on.some((p) => !['PS3', 'PSVITA', 'VITA', 'PSTV'].includes(p))) return null;
  return on.includes('PS3') ? 'ps3_game' : 'psvita_game';
}

function trophySets(value) {
  if (!Array.isArray(value)) return null;
  const distinct = new Map();
  for (const set of value) {
    const id = set?.npCommunicationId;
    if (typeof id !== 'string' || !id.trim()) return null;
    if (!distinct.has(id)) distinct.set(id, set);
  }
  return [...distinct.values()];
}

export const psn = {
  id: 'psn',
  identity: ['account_id'],
  label: 'PlayStation',
  group: 'store',
  fields: [
    { key: 'npsso', label: 'NPSSO token', type: 'password', required: true,
      steps: [
        'Sign in at https://www.playstation.com with your PlayStation account.',
        'In the same browser, open https://ca.account.sony.com/api/v1/ssocookie',
        'It shows {"npsso":"…"}: copy the 64 letters and numbers between the quotes after npsso and paste them here.',
      ],
      help: `The token signs ${BRAND.name} in to read your own play. It is swapped for a sign-in that lasts about two months. When that runs out, the account shows a sign-in problem and you paste a fresh token the same way.` },
    { key: 'presence', label: 'See when you start and stop playing', type: 'select', options: ['on', 'off'], required: false, help: 'Checks what you are playing every minute, so sessions get exact start and end times.' },
  ],
  need: 'A sign-in token, copied from playstation.com',
  minutes: 1,
  about: 'Your PS4 and PS5 games with when you first and last played them, what you are playing right now, and your trophies, those from the PS3 and PS Vita included.',
  notes: 'The richest data of any platform: total play duration, first AND last played time and launch count per PS4/PS5 title - pre-tracking history is dated with high confidence. Live presence pins sessions to exact times. Your trophies (grade, rarity, earned times) are kept too.',
  profile: {
    history: {
      update: 'delayed',          // playDuration lands on Sony's backend after the session
      lag_min: 15,
      last_played: 'end',
      first_played: true,         // firstPlayedDateTime
      play_count: true,           // playCount = launches; deltas = sessions in a window
      complete_library: true,
      single_title: true,         // one game runs at a time per account
      grouping: 'concept',        // PS4 and PS5 versions of one game share a concept id
    },
    presence: { interval_sec: 60, sync_after_sec: 900 },
  },
  capabilities: {
    lifetime: 'gamelist v2 playDuration (ISO-8601 duration)',
    recent: null,
    last_played: 'lastPlayedDateTime',
    first_played: 'firstPlayedDateTime',
    play_count: 'playCount (number of launches) - deltas split syncs into individual sessions',
    per_device: 'category (ps4_game / ps5_native_game / pspc_game)',
    presence: 'basicPresences: gameTitleInfoList while online',
    history_anchors: 'first + last played + launch count (high confidence), plus trophy earned times (trophy API, ~1 request per game) for when play happened in between',
    achievements: 'Earned trophies (the enrichment request: earned time, grade, % of players) + the title\'s trophy list (names, details, icons; 1 request per trophy set, only while not stored yet)',
    rate_limit: 'Undocumented; roughly 300 requests per 15 minutes. A sync costs ~1 request per 200 titles.',
    limitations: [
      'PS3 and PS Vita games come from your trophies: which ones, and when each trophy was earned. Sony keeps no play time for them, so their hours can only be estimated (Settings › Games with no hours). PSP games had no trophies and are not listed.',
      'Uses the PlayStation App\'s private API; the NPSSO must be refreshed roughly every 2 months.',
      'playDuration can lag the end of a session by several minutes; streaming (PS Plus cloud) may not be counted.',
      'Titles you only own but never launched do not appear.',
    ],
  },

  async fetchLibrary(account, ctx) {
    let tok = await getToken(account, ctx);
    const state = { ...account.state, ...tok, account_id: account.state.account_id || playerIn(tok.access_token) };
    // Sony can drop an access token before the time it gave (a new sign-in elsewhere, a password
    // change): a kept one it refuses is renewed once, rather than failing every sync until it runs out
    let renewed = tok.access_token !== account.state?.access_token;
    const list = async (url) => {
      try {
        return await ctx.http(url, { headers: { Authorization: `Bearer ${tok.access_token}`, 'Accept-Language': 'en-US' } });
      } catch (err) {
        if (err.status !== 401 || renewed) throw err;
        renewed = true;
        tok = await getToken({ ...account, state: { ...account.state, access_token: null, access_expires_at: 0 } }, ctx);
        Object.assign(state, tok);
        return ctx.http(url, { headers: { Authorization: `Bearer ${tok.access_token}`, 'Accept-Language': 'en-US' } });
      }
    };
    const items = [];
    const seen = new Map();
    const incomplete = () => new ProviderError('PlayStation returned an incomplete game list. Your saved games are unchanged. Try syncing again later.');
    let expected, offset = 0;
    for (let page = 0; page < 1000; page++) {
      const data = await list(`${M}/gamelist/v2/users/me/titles?categories=ps4_game,ps5_native_game,pspc_game&limit=200&offset=${offset}`);
      if (!Array.isArray(data?.titles)) throw incomplete();
      if (data.totalItemCount != null) {
        if (!/^[0-9]+$/.test(String(data.totalItemCount))) throw incomplete();
        const count = Number(data.totalItemCount);
        if (expected != null && count !== expected) throw incomplete();
        expected = count;
      }
      const before = seen.size;
      for (const t of data.titles) {
        if (typeof t?.titleId !== 'string' || !t.titleId.trim()) throw incomplete();
        // A title can move between requests. An overlapping page may
        // still provide every title, but no title can be counted twice.
        const previous = seen.get(t.titleId);
        if (previous) {
          // Do not add two lifetime readings together. A later page can
          // still supply a duration that the first page could not give.
          if (previous.playtimeMin == null) previous.playtimeMin = parseDuration(t.playDuration, null);
          continue;
        }
        items.push({
          extId: t.titleId,
          title: t.name || t.concept?.name || t.titleId,
          playtimeMin: parseDuration(t.playDuration, null),
          lastPlayedAt: t.lastPlayedDateTime ? Date.parse(t.lastPlayedDateTime) : null,
          firstPlayedAt: t.firstPlayedDateTime ? Date.parse(t.firstPlayedDateTime) : null,
          playCount: Number.isFinite(t.playCount) ? t.playCount : null,
          iconUrl: t.imageUrl || null,
          coverUrl: psnCover(t),
          groupKey: t.concept?.id ? `psn-concept:${t.concept.id}` : null,
          meta: { category: t.category, conceptId: t.concept?.id, ...psnArt(t.concept?.media?.images) },
        });
        seen.set(t.titleId,items.at(-1));
      }
      if (offset && seen.size === before && data.titles.length) throw incomplete();
      if (data.nextOffset == null) {
        if (expected != null && expected !== items.length) throw incomplete();
        await nameOf(state, ctx);
        items.push(...await this.olderGames(account, ctx, state));
        return { items, state };
      }
      const next = Number(data.nextOffset);
      if (!data.titles.length || !Number.isSafeInteger(next) || next <= offset) throw incomplete();
      offset = next;
    }
    throw incomplete();
  },

  /**
   * PS3 and PS Vita games with a trophy earned: { items }, without play time, which Sony does not keep
   * for them. They are only in the list of trophy sets, read once a day. The games already here stay as
   * they were on the days between and when Sony does not answer.
   */
  async olderGames(account, ctx, state) {
    const kept = () => (state.older || []).map((id) => [id, ctx.getEntry?.(id)]).filter(([, e]) => e).map(([id, e]) => ({
      extId: id, title: e.title, cachedPlaytime: true, playtimeMin: e.playtime_min, lastPlayedAt: e.last_played_at, iconUrl: e.icon_url, coverUrl: e.cover_url, meta: JSON.parse(e.meta || '{}'),
    }));
    if (Date.now() - state.older_at < DAY || ctx.onDevice?.()) return kept();
    const found = new Map(); let expected = null;
    try {
      for (let offset = 0, seen = 0; ;) {
        if (ctx.stopped?.()) return kept();
        const r = await ctx.http(`${M}/trophy/v1/users/me/trophyTitles?limit=800&offset=${offset}`, { headers: { Authorization: `Bearer ${state.access_token}`, 'Accept-Language': 'en-US' } }, { retries: 1 });
        if (!Array.isArray(r?.trophyTitles)) throw new ProviderError('PlayStation returned no list of trophy sets');
        expected ??= r.totalItemCount;
        seen += r.trophyTitles.length;
        for (const t of r.trophyTitles) {
          const category = olderConsole(t?.trophyTitlePlatform);
          const title = text(t?.trophyTitleName, 300)?.replace(/\s+/g, ' ').trim();
          const earned = Object.values(t?.earnedTrophies || {}).reduce((n, x) => n + (Number(x) || 0), 0);
          if (!category || !title || !earned || !SET_ID.test(t.npCommunicationId)) continue;
          const last = Date.parse(t.lastUpdatedDateTime);
          found.set(t.npCommunicationId, {
            extId: t.npCommunicationId, title, lastPlayedAt: Number.isFinite(last) ? last : null,
            iconUrl: text(t.trophyTitleIconUrl), coverUrl: null, meta: { category, no_time: true },
          });
        }
        const next = Number(r.nextOffset);
        if (r.nextOffset == null || !(next > offset) || !r.trophyTitles.length) {
          if (Number.isFinite(expected) && seen < expected) throw new ProviderError('PlayStation returned an incomplete list of trophy sets');
          break;
        }
        offset = next;
      }
    } catch (err) {
      // (an account whose trophies Sony won't give has nothing to put right: asked again tomorrow)
      if (err.status === 403 || err.status === 404) state.older_at = Date.now();
      else ctx.warn?.(`PS3 and PS Vita games: ${err.message}`);
      return kept();
    }
    // (one that is gone from the list, hidden on PlayStation, stays here)
    const items = [...[...found.values()].map((it) => {
      const e = ctx.getEntry?.(it.extId);
      return { ...it, cachedPlaytime: true, playtimeMin: e?.playtime_min ?? 0, lastPlayedAt: Math.max(it.lastPlayedAt || 0, e?.last_played_at || 0) || null };
    }), ...kept().filter((it) => !found.has(it.extId))];
    Object.assign(state, { older: items.map((it) => it.extId), older_at: Date.now() });
    return items;
  },

  /**
   * Trophy earned times: real moments of play between first and last played. Maps titles to
   * trophy sets 5 at a time, then reads each set's earned trophies (PS5 sets are "trophy2").
   * Kept well under Sony's ~300 requests / 15 min: spaced calls, at most 120 per run.
   */
  async enrich(account, entries, ctx, { maxCalls = 120, knownSets = false } = {}) {
    const tok = await getToken(account, ctx);
    const renewed = tok.access_token !== account.state.access_token;
    if (renewed) Object.assign(account.state, tok);
    const headers = { Authorization: `Bearer ${tok.access_token}`, 'Accept-Language': 'en-US' };
    const gap = spacer(3200);
    const updates = [];
    let calls = 0;
    // (asked as the player signed in: another account's answer can lack a set only this one has)
    const setsKey = (e) => `psn:sets:${account.id}:${e.ext_id}`;
    // trophy lists (names, icons) are read once per set, capped on their own per run
    const details = { calls: 0, max: maxCalls };
    // A phone lock during a pacing delay must not start another request.
    // Return only finished titles so the interrupted one stays due.
    batches: for (let i = 0; i < entries.length && calls < maxCalls; i += 5) {
      if (ctx.stopped?.()) break;
      const batch = entries.slice(i, i + 5);
      let titles;
      // reading achievements again (knownSets): trophy sets mapped within the last day are reused
      // (a PS3 or Vita game is a trophy set itself, so nothing has to be looked up)
      const mapped = batch.map((e) => (SET_ID.test(e.ext_id) ? { value: [{ npCommunicationId: e.ext_id, npServiceName: 'trophy' }] } : knownSets ? ctx.cache?.get(setsKey(e)) : null));
      if (mapped.every(Boolean)) titles = new Map(batch.map((e, k) => [e.ext_id, mapped[k].value]));
      else {
        await gap();
        if (ctx.stopped?.()) break;
        calls++;
        try {
          const ask = batch.filter((e) => !SET_ID.test(e.ext_id));
          const r = await ctx.http(`${M}/trophy/v1/users/me/titles/trophyTitles?npTitleIds=${ask.map((e) => encodeURIComponent(e.ext_id)).join(',')}`, { headers }, { retries: 1 });
          if (!Array.isArray(r?.titles)) throw new ProviderError('PlayStation returned no trophy sets');
          titles = new Map();
          for (const row of r.titles) {
            if (!row?.npTitleId) continue;
            const id = row.npTitleId;
            // Conflicting rows for a single title are not a complete reply.
            titles.set(id, titles.has(id) ? null : trophySets(row.trophyTitles));
          }
          for (const [k, e] of batch.entries()) if (SET_ID.test(e.ext_id)) titles.set(e.ext_id, mapped[k].value);
          for (const e of ask) {
            const sets = titles.get(e.ext_id);
            if (sets) ctx.cache?.set(setsKey(e), sets, DAY);
          }
        } catch (err) {
          if (err.rateLimited || err.auth || err.blocked) break;
          const none = err.status === 404 || err.status === 400;
          for (const e of batch) updates.push({ entryId: e.id, anchors: [], done: none, away: noAnswer(err), ...(none ? { achievements: null } : {}) });
          continue;
        }
      }
      const answered = batch.some(e => titles.get(e.ext_id));
      for (const e of batch) {
        const sets = titles.get(e.ext_id);
        if (!sets) {
          updates.push({ entryId: e.id, anchors: [], done: false, away: answered ? true : 'all' });
          continue;
        }
        const u = { entryId: e.id, anchors: [], done: true };
        const items = [];
        for (const [k, set] of sets.entries()) {
          if (ctx.stopped?.()) break batches;
          if (calls >= maxCalls) { u.done = false; break; }
          await gap();
          if (ctx.stopped?.()) break batches;
          calls++;
          const svc = set.npServiceName || (JSON.parse(e.meta || '{}').category === 'ps5_native_game' ? 'trophy2' : 'trophy');
          let r = null;
          try {
            r = await ctx.http(`${M}/trophy/v1/users/me/npCommunicationIds/${encodeURIComponent(set.npCommunicationId)}/trophyGroups/all/trophies?npServiceName=${svc}`, { headers }, { retries: 1 });
            // (an empty answer says nothing about the trophies)
            if (!Array.isArray(r?.trophies)) { r = null; u.done = false; u.away = true; }
            u.anchors.push(...earnedTimes(r));
          } catch (err) {
            // Sony turning every request away for a while says nothing about this game: it stays due
            if (err.rateLimited || err.blocked) { updates.push({ entryId: e.id, anchors: u.anchors, done: false, away: 'all' }); break batches; }
            if (!(err.status === 404 || err.status === 400 || err.status === 403)) { u.done = false; u.away = noAnswer(err); }
          }
          if (r) {
            const x = await this.trophyList(e, set.npCommunicationId, svc, r, ctx, { headers, gap, budget: details, order: k * 10_000 });
            if (ctx.stopped?.() && x.partial) break batches;
            items.push(...x.items);
            if (x.partial) u.partial = true;
            if (x.groups) u.groups = { ...u.groups, ...x.groups };
          }
        }
        // read: the trophies, or none at all (no set, or every set refused)
        if (items.length || u.done) u.achievements = items.length ? items : null;
        updates.push(u);
      }
    }
    // state only when the token was renewed here: anything else written meanwhile must stand
    return { updates, ...(renewed ? { state: tok } : {}) };
  },

  /**
   * One trophy set's rows from its earned list, completed with the set's own list (names,
   * details, icons) unless every earned trophy is stored with its name already. partial = the
   * names were needed but could not be read now (read again later).
   */
  async trophyList(e, comm, svc, earned, ctx, { headers, gap, budget, order = 0 }) {
    const known = new Map((ctx.knownAchievements?.(e.id) || []).map((k) => [k.ach_id, k]));
    // (a set whose list Sony refused within the last day is not asked again)
    const need = (earned?.trophies || []).some((t) => t?.trophyId != null && !known.get(`${comm}:${t.trophyId}`)?.named) && !ctx.cache?.get(`psn:nolist:${comm}`);
    let list = null;
    let partial = false;
    if (need && (budget.calls >= budget.max || ctx.stopped?.())) partial = true;
    else if (need) {
      await gap();
      if (ctx.stopped?.()) return { items: parsePsnTrophies(earned, null, comm, order), partial: true };
      budget.calls++;
      try {
        list = await ctx.http(`${M}/trophy/v1/npCommunicationIds/${encodeURIComponent(comm)}/trophyGroups/all/trophies?npServiceName=${svc}`, { headers }, { retries: 1 });
      } catch (err) {
        if (!err.blocked && (err.status === 404 || err.status === 400 || err.status === 403)) ctx.cache?.set(`psn:nolist:${comm}`, true, DAY);
        else partial = true;
      }
    }
    const items = parsePsnTrophies(earned, list, comm, order);
    return { items, partial, groups: await this.groupNames(e, comm, svc, items, ctx, { headers, gap, budget }) };
  },

  /**
   * What a set's add-on groups are called ({ "<set>:<group id>": name }), asked once per set that
   * has add-ons with a trophy unlocked whose names are not stored with the copy yet (meta.trophy_groups). undefined:
   * nothing to ask, or not now. The names are a nicety: a refusal is not asked again for a day and
   * never fails the read.
   */
  async groupNames(e, comm, svc, items, ctx, { headers, gap, budget }) {
    // (only add-ons with something unlocked are shown, so only those are worth a request)
    const ids = [...new Set(items.filter((i) => i.unlocked).map((i) => i.group).filter((g) => g && g !== 'default'))];
    if (!ids.length) return undefined;
    let known = {};
    try { known = JSON.parse(e.meta || '{}').trophy_groups || {}; } catch { /* none stored */ }
    if (ids.every((g) => known[`${comm}:${g}`]) || ctx.cache?.get(`psn:nogroups:${comm}`)) return undefined;
    if (budget.calls >= budget.max || ctx.stopped?.()) return undefined;
    await gap();
    if (ctx.stopped?.()) return undefined;
    budget.calls++;
    const groups = {};
    try {
      const r = await ctx.http(`${M}/trophy/v1/npCommunicationIds/${encodeURIComponent(comm)}/trophyGroups?npServiceName=${svc}`, { headers }, { retries: 1 });
      for (const g of Array.isArray(r?.trophyGroups) ? r.trophyGroups : []) {
        const id = text(g?.trophyGroupId, 20); const name = text(g?.trophyGroupName, 200)?.trim();
        if (id && id !== 'default' && name) groups[`${comm}:${id}`] = name;
      }
    } catch { /* asked again tomorrow */ }
    if (!ids.every((g) => groups[`${comm}:${g}`])) ctx.cache?.set(`psn:nogroups:${comm}`, true, DAY);
    return Object.keys(groups).length ? groups : undefined;
  },

  /** Read titles' trophies again (played since, or never read): the requests of enrichment, sets mapped recently reused. */
  async achievements(account, entries, ctx, { maxCalls = 120 } = {}) {
    const { updates, state } = await this.enrich(account, entries, ctx, { maxCalls, knownSets: true });
    return { updates: updates.map(({ entryId, achievements, done, partial, away, groups }) => ({ entryId, achievements, done, partial, away, ...(groups ? { groups } : {}) })), state };
  },

  async presence(account, ctx) {
    const tok = await getToken(account, ctx);
    const renewed = tok.access_token !== account.state.access_token;
    if (renewed) Object.assign(account.state, tok); // caller persists state
    const ids = [account.state.account_id, 'me'].filter(Boolean);
    let lastErr;
    for (const id of ids) {
      try {
        const data = await ctx.http(`${M}/userProfile/v1/internal/users/${id}/basicPresences?type=primary`, { headers: { Authorization: `Bearer ${tok.access_token}` } }, { retries: 0 });
        const p = data?.basicPresence || {};
        const expected = account.state.account_id || playerIn(tok.access_token);
        if (expected && [data?.accountId, p.accountId].some(id => id != null && String(id) !== String(expected))) {
          return { playing: [], unverified: true, unavailable: 'PlayStation could not confirm your profile.' };
        }
        const playing = (p.gameTitleInfoList || []).map((g) => ({ extId: g.npTitleId, title: g.titleName, device: g.launchPlatform || g.format || null }));
        const status = p.primaryPlatformInfo?.onlineStatus || p.availability;
        const online = !status ? null : /^online$|^availabletoplay$/i.test(status) ? 'Online' : /offline|unavailable/i.test(status) ? 'Offline' : String(status);
        return { playing, online, seen: playing.map((g) => ({ id: g.extId, name: g.title, device: g.device })), ...(renewed ? { state: tok } : {}) };
      } catch (err) {
        if (err.rateLimited || err.auth || err.blocked) throw err; // the fallback id would only cost another call
        lastErr = err;
      }
    }
    throw lastErr;
  },
};
