import { minutesValue } from '../util.js';
import crypto from 'node:crypto';
import { ProviderError } from './http.js';
import { BRAND } from '../brand.js';
import { otherPlayer } from './serveruser.js';
import { PARENTAL_APP, parentalDays, parentalFields } from './nintendo-parental.js';

// Play history is what Nintendo's store app shows under "Play Activity" (the Nintendo Store app,
// called My Nintendo in Japan before 2025). You sign in to your Nintendo Account once as that app's
// public client, and the session token it gives (valid about two years) reads the list.
//  - It has to be that client and scope: a token signed in as the Nintendo Switch Online app
//    (71b963c1b7b6d119) is turned away by the play history service with a 403.
//  - The service moved with the app's 2025 relaunch: the addresses older tools use are gone
//    (news-api.entry.nintendo.co.jp answers 590, a maintenance page; mypage-api.entry.nintendo.co.jp
//    no longer resolves). The current one needs a `gentry-locale` header, which also decides the
//    language of the titles, and names a title's console `platform` (HAC Switch, BEE Switch 2) where
//    the old ones said `deviceType`.
//  - It answers a client that says who it is, so Vestigo does: no app's User-Agent is borrowed.
const CLIENT_ID = '5c38e31cd085304b';
const REDIRECT = `npf${CLIENT_ID}://auth`;
const SCOPE = 'openid user user.mii user.email user.links[].id';
/** The Nintendo apps an account signs in as: the store app (play history), and the Parental Controls app (nintendo-parental.js). */
const STORE_APP = { client: CLIENT_ID, scope: SCOPE };
const redirectOf = (app) => `npf${app.client}://auth`;
const ACCOUNTS = 'https://accounts.nintendo.com/connect/1.0.0';
const PLAY_HISTORY = 'https://app-api.znej.nintendo.com/api/v2.0/users/me/play_histories';
const ME = 'https://api.accounts.nintendo.com/2.0.0/users/me';
const LOCALE = 'en-US';
const UA = `${BRAND.name} (self-hosted play tracker)`;

// sign-in links handed out and not used yet: the code verifier stays here, never in the link
const pending = new Map();
const PENDING_MS = 60 * 60_000;

const b64url = (buf) => Buffer.from(buf).toString('base64url');

/**
 * Sign-ins handed out, kept in `store` too ({ get() -> { state: { verifier, at, token? } }, set(map) },
 * the server's settings): a restart, or iOS closing the app while you sign in at Nintendo in the
 * browser, must not lose the verifier the pasted link is checked with. Only the last hour's, 20 at most.
 */
function remember(store, state, value, now = Date.now()) {
  pending.set(state, value);
  if (!store) return;
  try {
    const kept = Object.entries({ ...(store.get() || {}), [state]: value }).filter(([, v]) => v && v.at >= now - PENDING_MS).sort((a, b) => b[1].at - a[1].at).slice(0, 20);
    store.set(Object.fromEntries(kept));
  } catch { /* the in-memory copy still works until a restart */ }
}
/** Tests: forget the sign-ins held in memory, as a restart does. */
export function _forgetPending() { pending.clear(); }
function recall(store, state, now = Date.now()) {
  if (!state) return null;
  const p = pending.get(state) || (() => { try { return store?.get()?.[state] || null; } catch { return null; } })();
  return p && p.at >= now - PENDING_MS ? p : null;
}

/** A Nintendo Account sign-in link (PKCE); its verifier is kept for an hour, by the link's state. */
export function signInUrl(now = Date.now(), store = null, app = STORE_APP) {
  for (const [k, v] of pending) if (v.at < now - PENDING_MS || pending.size > 20) pending.delete(k);
  const state = b64url(crypto.randomBytes(24));
  const verifier = b64url(crypto.randomBytes(32));
  remember(store, state, { verifier, at: now }, now);
  const params = new URLSearchParams({
    state, redirect_uri: redirectOf(app), client_id: app.client, scope: app.scope, response_type: 'session_token_code',
    session_token_code_challenge: b64url(crypto.createHash('sha256').update(verifier).digest()),
    session_token_code_challenge_method: 'S256', theme: 'login_form',
  });
  return { url: `${ACCOUNTS}/authorize?${params}`, expires_at: now + PENDING_MS };
}

/** The session token code and state of a pasted "npf…://auth#session_token_code=…" link. */
export function parseLink(link) {
  const s = String(link || '').trim();
  const hash = s.includes('#') ? s.slice(s.indexOf('#') + 1) : s.split('?')[1] || '';
  const p = new URLSearchParams(hash);
  return { code: p.get('session_token_code'), state: p.get('state') };
}

async function sessionToken(account, ctx) {
  if (account.config.session_token) return { token: String(account.config.session_token).trim(), fresh: false };
  if (account.state?.session_token) return { token: account.state.session_token, fresh: false };
  return { token: await exchangeLink(account.config.sign_in_link, ctx), fresh: true };
}

/** The session token a pasted sign-in link stands for. */
async function exchangeLink(link, ctx, app = STORE_APP) {
  const { code, state } = parseLink(link);
  if (!code) throw new ProviderError(`Paste the link of "Select this account" from the Nintendo sign-in page (it starts with ${redirectOf(app)})`, { auth: true });
  const p = recall(ctx.signIns, state);
  // (exchanged already, by a Test of the form before it was saved: a link works only once)
  if (p?.token) return p.token;
  if (!p) throw new ProviderError('This sign-in link is from an earlier sign-in page, or more than an hour old. Open the Nintendo sign-in again and paste the new link.', { auth: true });
  const r = await ctx.http(`${ACCOUNTS}/api/session_token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json', 'User-Agent': UA },
    body: new URLSearchParams({ client_id: app.client, session_token_code: code, session_token_code_verifier: p.verifier }).toString(),
  }, { retries: 1 }).catch((err) => {
    if (err.status === 400) throw new ProviderError('Nintendo rejected this sign-in link (each one works once, for a few minutes). Open the Nintendo sign-in again and paste the new link.', { auth: true, status: 400 });
    throw err;
  });
  if (!r?.session_token) throw new ProviderError('Nintendo returned no session token for this sign-in link', { auth: true });
  p.token = r.session_token;
  remember(ctx.signIns, state, p);
  return r.session_token;
}

async function accessToken(account, ctx) {
  const { token, fresh } = await sessionToken(account, ctx);
  // The one-use link has been spent. Keep its durable result on this saved
  // account even if the next request fails or iOS suspends the app. Preview
  // requests have no keepState and still rely on the pending sign-in.
  if (fresh) ctx.keepState?.({ session_token: token });
  return { ...await mint(token, ctx), session: fresh ? token : null };
}

/** The short-lived tokens a session token gives. */
async function mint(token, ctx, app = STORE_APP) {
  const r = await ctx.http(`${ACCOUNTS}/api/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': UA },
    body: JSON.stringify({ client_id: app.client, session_token: token, grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer-session-token' }),
  }, { retries: 1 }).catch((err) => {
    if (err.status === 400 || err.status === 401) throw new ProviderError('Nintendo no longer accepts this sign-in (it lasts about two years, and ends if you sign out of all devices). Sign in again from the account\'s settings.', { auth: true, status: err.status });
    throw err;
  });
  if (!r?.access_token) throw new ProviderError('Nintendo returned no access token', { auth: true });
  return { access: r.access_token, id: r.id_token || null };
}

/** The Nintendo Account a token belongs to, or null when it doesn't say. */
function playerIn(token) {
  try { return JSON.parse(Buffer.from(String(token).split('.')[1], 'base64url').toString('utf8')).sub || null; } catch { return null; }
}

const DAY = 86_400_000;
const time = (v) => { const t = Date.parse(v || ''); return Number.isFinite(t) && t > 0 ? t : null; };

// What the play history service's refusals mean. A sign-in it does not take for its own app gets a
// bare "403 Forbidden" page, which reads like a network block that passes with time: it is not one.
// 590 is its maintenance page (and what a retired address answers for good).
const refused = (err) => {
  if (err?.status === 403) return new ProviderError(`Nintendo's play history service refused this sign-in (403). Sign in again from the account's settings. If it is refused again, Nintendo has changed what its store app sends and ${BRAND.name} needs an update: export diagnostics from System`, { auth: true, status: 403 });
  if (err?.status === 590) return new ProviderError(`Nintendo's play history service is down for maintenance (590). It is tried again on the next sync. If it stays this way for days, Nintendo has moved the service and ${BRAND.name} needs an update: export diagnostics from System`, { status: 590 });
  return err;
};

/**
 * Library items from a play_histories reply: lifetime minutes, first/last played, the last 7 days.
 * A title played on two consoles has an entry for each (Switch and Switch 2): they are one game here,
 * their minutes added. Titles you hid in the app (hiddenTitleList) stay out.
 */
export function parsePlayHistory(data, now = Date.now()) {
  const key = (t) => String(t?.titleId || '').toUpperCase();
  const list = (v) => (Array.isArray(v) ? v : []); // (a part that is not a list says nothing: the rest is still read)
  const hidden = new Set(list(data?.hiddenTitleList).map((h) => key(typeof h === 'string' ? { titleId: h } : h)).filter(Boolean));
  const recent = new Map();
  // the days each title was played on lately: Nintendo dates every day (playedDate, a bare date)
  const days = new Map();
  // and the minutes of each of those days (a gap's lump is placed on them: sync.js step G)
  const perDay = new Map();
  let listedFrom = null;
  // A daily total may be repeated by overlapping reports. Keep the highest
  // reading on that console, but count another console separately.
  const daily = new Map();
  for (const day of list(data?.recentPlayHistories)) {
    const on = time(day?.playedDate);
    const bare = /^\d{4}-\d{2}-\d{2}/.test(String(day?.playedDate || '')) ? String(day.playedDate).slice(0, 10) : null;
    if (day?.playedDate && (!bare || !on || !Number.isFinite(Date.parse(bare)) || new Date(bare).toISOString().slice(0,10)!==bare)) continue;
    if (bare && (!listedFrom || bare < listedFrom)) listedFrom = bare;
    for (const t of list(day?.dailyPlayHistories)) {
      const id = key(t);
      if (!id) continue;
      const value = minutesValue(t.totalPlayedMinutes);
      if (!(value > 0)) continue;
      let min = value;
      if (bare) {
        const row = JSON.stringify([bare,id,t.platform || t.deviceType || '']);
        min -= daily.get(row) || 0;
        if (min <= 0) continue;
        daily.set(row,value);
      }
      recent.set(id, (recent.get(id) || 0) + min);
      if (on != null && min > 0) days.set(id, [...(days.get(id) || []), on]);
      if (bare) {
        // Gap placement consumes one row per played day, even when two
        // consoles contributed or Nintendo revised a subtotal on that day.
        if (!perDay.has(id)) perDay.set(id,new Map());
        const totals = perDay.get(id);
        totals.set(bare,(totals.get(bare) || 0) + min);
      }
    }
  }
  const out = new Map();
  // minutes of each title's row per console: one console's row twice is the same play, never more of it
  const rows = new Map();
  const missing = new Map();
  for (const t of list(data?.playHistories)) {
    const id = key(t);
    if (!id || hidden.has(id)) continue;
    const value = minutesValue(t.totalPlayedMinutes);
    const complete = Number.isFinite(value);
    const minutes = complete ? value : 0;
    const first = time(t.firstPlayedAt); const last = time(t.lastPlayedAt);
    const device = t.platform || t.deviceType || null;
    const days = Number.isFinite(t.totalPlayedDays) ? t.totalPlayedDays : null;
    const it = out.get(id);
    const row = `${id}|${device ?? ''}`;
    const before = rows.get(row);
    // One readable duplicate is enough for that console, including a real zero.
    if (complete) {
      missing.delete(row);
      rows.set(row, Math.max(before ?? 0, minutes));
    } else if (before == null) missing.set(row, id);
    if (!it) {
      out.set(id, { extId: id, title: t.titleName || id, playtimeMin: minutes, recentMin: recent.get(id) || 0, firstPlayedAt: first, lastPlayedAt: last,
        iconUrl: t.imageUrl || null, coverUrl: t.imageUrl || null, meta: { device, played_days: days } });
      continue;
    }
    it.playtimeMin += before == null ? minutes : Math.max(0, minutes - before);
    if (first && (!it.firstPlayedAt || first < it.firstPlayedAt)) it.firstPlayedAt = first;
    if (last && (!it.lastPlayedAt || last > it.lastPlayedAt)) it.lastPlayedAt = last;
    if (device && !String(it.meta.device || '').split('+').includes(device)) it.meta.device = it.meta.device ? `${it.meta.device}+${device}` : device;
    if (days != null && before == null) it.meta.played_days = (it.meta.played_days || 0) + days;
  }
  // Keep a subtotal on first import, but don't treat it as a complete counter.
  for (const id of missing.values()) out.get(id).incompletePlaytime = true;
  // Recent minutes come with their days: the window reaches back to the first of them (not a fixed
  // 7 days before now, which put play from before the last played time after it). A playedDate is a
  // bare date in the player's own time zone, so a day may begin as early as 14 hours before its UTC
  // midnight (UTC+14): the window starts there, and only a last played time from before even that
  // is stale (a day after it was played on): then it moves to the day. (The minutes of each day are
  // not placed day by day; history spreads their total over the window.)
  const EARLIEST = 14 * 3_600_000;
  for (const it of out.values()) {
    if (perDay.has(it.extId)) {
      it.recentByDay = Array.from(perDay.get(it.extId), ([day,minutes]) => ({day,minutes})).sort((a,b)=>a.day.localeCompare(b.day));
      it.recentFrom = listedFrom;
    }
    const on = days.get(it.extId);
    if (!on?.length) continue;
    const first = Math.min(...on) - EARLIEST; const last = Math.max(...on) - EARLIEST;
    if (first <= now) it.recentWindowDays = Math.max(1, Math.ceil((now - first) / DAY));
    if (last <= now && (!it.lastPlayedAt || it.lastPlayedAt < last)) it.lastPlayedAt = Math.min(now, last + EARLIEST + DAY / 2);
  }
  return [...out.values()];
}

export const nintendo = {
  id: 'nintendo',
  identity: ['nintendo_user'],
  label: 'Nintendo',
  group: 'store',
  fields: [
    { key: 'sign_in_link', label: 'Sign-in link', type: 'password', required: false, sign_in: true, placeholder: `${REDIRECT}#session_token_code=…`,
      // (the button's link opens Nintendo's phone app: followed in a browser it goes nowhere, so it is copied)
      steps: [
        'Open the Nintendo sign-in and sign in to your Nintendo Account.',
        'On the page that follows, do not click "Select this account". Right-click it (on a phone, press and hold) and choose Copy Link Address.',
        'Paste the link below within an hour, then Connect.',
      ],
      // in the iPhone app the sign-in opens in the system's sheet, which catches that link and fills it in
      app_steps: [
        'Open the Nintendo sign-in and sign in to your Nintendo Account.',
        'Tap "Select this account". The sheet closes and the link is filled in below for you.',
        'Then tap Connect & import (or Save, for an account you already have).',
      ],
      app_help: 'The link works once, and for about an hour.',
      help: `Clicking "Select this account" does nothing in Chrome, and Safari says the address is invalid: the link opens Nintendo's phone app, which a browser cannot do. That is expected. The link you copy starts with ${REDIRECT} and works once.` },
    { key: 'session_token', label: 'Session token', type: 'password', required: false, help: 'Instead of a sign-in link: a Nintendo Account session token for the Nintendo Store app (My Nintendo), from another tool. One for the Nintendo Switch Online app does not work here.' },
    ...parentalFields,
  ],
  need: 'Your Nintendo Account sign-in',
  minutes: 1,
  about: 'Your Nintendo Switch play history: time per game, first and last played, and the last week day by day.',
  notes: 'Your Nintendo Switch play history, as the Nintendo Store app shows it under Play Activity: total play time, first and last played per title, and the last 7 days day by day. One sign-in, kept for about two years.',
  profile: {
    history: {
      update: 'delayed',          // the console uploads play history now and then; hours can pass
      lag_min: 60,
      last_played: 'end',
      first_played: true,         // firstPlayedAt
      recent: { days: 7, strict: false },
      complete_library: true,
      single_title: true,
    },
  },
  capabilities: {
    lifetime: 'play_histories totalPlayedMinutes',
    recent: 'recentPlayHistories - minutes per title per day, last 7 days',
    last_played: 'lastPlayedAt',
    first_played: 'firstPlayedAt',
    play_count: null,
    per_device: null,
    presence: null,
    history_anchors: 'first + last played, days played',
    rate_limit: 'Undocumented; a sync costs 3 requests.',
    limitations: [
      'Uses the private API of the Nintendo Store app (My Nintendo), as its public client; no Nintendo Switch Online membership is needed.',
      'Play history reaches Nintendo when the console is online and uploads it, which can be hours after you play.',
      'No live "playing now", achievements or per-device minutes.',
      'Titles hidden from play history in the app are not listed.',
      'Older days need a console linked to the Nintendo Switch Parental Controls app, and a second sign-in.',
    ],
  },

  /** For the account form: a fresh sign-in link (PKCE; the verifier stays on this server), for the Parental Controls app when asked. */
  signInUrl: (now, store, which) => signInUrl(now, store, which === 'parental' ? PARENTAL_APP : STORE_APP),

  /** What a new or edited account is missing, if anything. */
  checkConfig: (config) => {
    const older = String(config.parental_sign_in_link || '').trim();
    if (older && !(older.startsWith(redirectOf(PARENTAL_APP)) && parseLink(older).code)) {
      return { field: 'parental_sign_in_link', message: `That is not the Parental Controls sign-in link. Use the button above this field, then copy the link of "Select this account". It starts with ${redirectOf(PARENTAL_APP)}` };
    }
    const link = String(config.sign_in_link || '').trim();
    const field = 'sign_in_link';
    if (!link) return String(config.session_token || '').trim() ? null : { field, message: 'Missing: Sign-in link (or a session token)' };
    // (anything else is refused here: it was saved, and only the first sync said so)
    if (link.startsWith(REDIRECT) && parseLink(link).code) return null;
    return { field, message: `That is not the sign-in link. On Nintendo's page, right-click "Select this account" (on a phone, press and hold it), copy its link and paste it here. It starts with ${REDIRECT}` };
  },

  async fetchLibrary(account, ctx) {
    const tok = await accessToken(account, ctx);
    const was = account.state?.nintendo_user;
    // another person's sign-in: their totals would be taken for play
    const mine = (id) => { if (was && id && id !== was) throw otherPlayer('Nintendo', 'sign_in_link'); return id; };
    let who = mine(playerIn(tok.id) || playerIn(tok.access));
    const get = (url, bearer, more = {}) => ctx.http(url, { headers: { Authorization: `Bearer ${bearer}`, Accept: 'application/json', 'User-Agent': UA, ...more } }, { retries: 1 });
    const history = (bearer) => get(PLAY_HISTORY, bearer, { 'gentry-locale': LOCALE });
    let data;
    try {
      data = await history(tok.access);
    } catch (err) {
      // the play history service takes the ID token as well as the access token
      if ((err.status === 401 || err.status === 403) && tok.id) data = await history(tok.id).catch((again) => { throw refused(again); });
      else throw refused(err);
    }
    if (!Array.isArray(data?.playHistories)) throw new ProviderError(`Nintendo's play history came back in an unexpected shape (keys: ${Object.keys(data || {}).join(', ') || 'none'})`);
    if (data.playHistories.some(t => typeof t?.titleId !== 'string' || !t.titleId.trim())) {
      throw new ProviderError('Nintendo returned an incomplete game list. Your saved games are unchanged. Try syncing again later.');
    }
    const state = { ...(tok.session ? { session_token: tok.session } : {}), ...(who ? { nintendo_user: who } : {}) };
    const items = parsePlayHistory(data);
    if (ctx.onDevice?.() && ctx.background?.()) return { items, state };
    try {
      const me = await get(ME, tok.access);
      if (!who && me?.id) { who = String(me.id); state.nintendo_user = who; }
      if (me?.nickname) Object.assign(state, { persona: me.nickname, avatar: me.mii?.imageUriTemplate ? String(me.mii.imageUriTemplate).replace('{}', 'png?type=face&width=140') : null });
    } catch (err) { ctx.warn?.(`Nintendo profile: ${err.message}`); }
    mine(who);
    const older = ctx.onDevice?.() ? null : await parentalDays(account, ctx, { exchangeLink, mint, ua: UA }, { nickname: state.persona });
    if (older) Object.assign(state, older.state);
    return { items, state, ...(older?.dated ? { dated: older.dated } : {}) };
  },
};
