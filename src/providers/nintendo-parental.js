// Older Nintendo days. The play history service gives the last 7 days only; the Nintendo Switch
// Parental Controls app keeps the minutes of each game per day: about a month of daily reports, and a
// monthly report for as many months as its service lists. The console has to be linked to that app.
//
// It is the same play the play history's totals already count, so it only says which days it was on
// (services/sync/dated.js). It is read once: play since tracking began is dated by the syncs.
//  - It needs a sign-in of its own, as that app's public client, and asks to read the console list
//    and the two reports only: never to change a limit or a setting.
//  - The service wants to know which version of the app its answers are for (X-Moon-*). Vestigo still
//    says who it is: no app's User-Agent is borrowed.
import { ProviderError } from './http.js';
import { BRAND } from '../brand.js';

export const PARENTAL_APP = { client: '54789befb391a838', scope: 'openid user moonOwnedDevice:administration moonDailySummary moonMonthlySummary' };
const API = 'https://app.lp1.znma.srv.nintendo.net';
const AGAIN_MS = 24 * 3_600_000; // a read that failed is tried again after a day
const MAX_MONTHS = 36; // per console

const more = 'Get the days you played before the last week';
export const parentalFields = [
  { key: 'parental_sign_in_link', label: 'Parental Controls sign-in link', type: 'password', required: false, optional: true, sign_in: 'parental', server_only: true, more,
    placeholder: `npf${PARENTAL_APP.client}://auth#session_token_code=…`,
    steps: [
      'For this your console has to be linked to Nintendo\'s free Parental Controls app. No play limit is needed.',
      'Open this second Nintendo sign-in with the Nintendo Account the app uses.',
      'Copy the link of "Select this account" the same way as above, and paste it here.',
    ],
    // (the app fills in the first sign-in's link by itself, not this one's: "as above" would mislead)
    app_steps: [
      'For this your console has to be linked to Nintendo\'s free Parental Controls app. No play limit is needed.',
      'Open this second Nintendo sign-in with the Nintendo Account the app uses.',
      'On the page that follows, press and hold "Select this account", copy its link and paste it here.',
    ],
    help: `Gives the days each game was played on from before ${BRAND.name}, as far back as the app has them. They replace estimated dates; your hours stay the same.` },
  { key: 'parental_player', label: 'Your name on the console', type: 'text', required: false, server_only: true, more,
    help: 'Only needed for older days, when several people play on the console: the user name shown there.' },
];

const headers = (bearer, ua) => ({
  Authorization: `Bearer ${bearer}`, Accept: 'application/json', 'User-Agent': ua,
  'X-Moon-App-Id': 'com.nintendo.znma', 'X-Moon-App-Display-Version': '2.7.0', 'X-Moon-App-Internal-Version': '740',
  'X-Moon-Os': 'ANDROID', 'X-Moon-Os-Version': '34', 'X-Moon-Os-Language': 'en-US', 'X-Moon-App-Language': 'en-US',
  'X-Moon-TimeZone': Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
});

const list = (v) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []);
const isDay = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const titleId = (v) => (typeof v === 'string' && /^[0-9a-f]{16}$/i.test(v) ? v.toUpperCase() : null);
const mins = (v) => (Number.isFinite(v) && v > 0 && v <= 1440 ? Math.round(v) : 0);
const person = (p) => ({ id: String(p?.profile?.playerId ?? p?.playerId ?? ''), name: String(p?.profile?.nickname ?? p?.nickname ?? '').trim() });

/** A daily report as [{ player, name, day, title, minutes }]. A day still being counted is left out. */
export function dailyRows(data) {
  const out = [];
  for (const d of list(data?.dailySummaries)) {
    if (!isDay(d.date) || d.result === 'CALCULATING') continue;
    for (const p of list(d.players)) {
      const who = person(p);
      for (const g of list(p.playedGames)) {
        const title = titleId(g.meta?.applicationId ?? g.applicationId);
        if (title && mins(g.playingTime)) out.push({ player: who.id, name: who.name, day: d.date, title, minutes: mins(g.playingTime) });
      }
    }
  }
  return out;
}

/** The same rows from a monthly report. */
export function monthlyRows(data) {
  const out = [];
  for (const p of list(data?.summary?.players)) {
    const who = person(p);
    for (const d of list(p.summary?.dailyStats)) {
      if (!isDay(d.date)) continue;
      for (const [id, g] of Object.entries(d.games || {})) {
        const title = titleId(id);
        if (title && mins(g?.totalTime)) out.push({ player: who.id, name: who.name, day: d.date, title, minutes: mins(g.totalTime) });
      }
    }
  }
  return out;
}

const same = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();

/** The rows that are yours: by the name you gave, else the only player, else the one with your Nintendo nickname. */
export function pickPlayer(rows, { name = '', nickname = '' } = {}) {
  const people = new Map();
  for (const r of rows) people.set(r.player, r.name || people.get(r.player) || '');
  const called = (n) => new Set([...people].filter(([, x]) => same(x, n)).map(([id]) => id));
  const names = [...new Set([...people.values()].filter(Boolean))];
  const mine = name ? called(name) : people.size === 1 ? new Set(people.keys()) : nickname ? called(nickname) : new Set();
  if (!mine.size && people.size) return { rows: [], names };
  return { rows: rows.filter((r) => mine.has(r.player)), names };
}

/** Rows of every console as { extId, days, from }: `from` is the first day anything is recorded on. */
export function datedFrom(consoles) {
  const games = new Map();
  let from = null;
  for (const rows of consoles) {
    const own = new Map(); // a day in both the daily and the monthly report is one day
    for (const r of rows) {
      const k = `${r.title}|${r.day}`;
      own.set(k, Math.max(own.get(k) || 0, r.minutes));
      if (!from || r.day < from) from = r.day;
    }
    for (const [k, minutes] of own) {
      const [title, day] = k.split('|');
      if (!games.has(title)) games.set(title, new Map());
      const days = games.get(title);
      days.set(day, (days.get(day) || 0) + minutes);
    }
  }
  return [...games].map(([extId, days]) => ({ extId, from, note: 'The day Nintendo says it was played',
    days: [...days].map(([day, minutes]) => ({ day, minutes: Math.min(1440, minutes) })).sort((a, b) => (a.day < b.day ? -1 : 1)) }));
}

/**
 * Read the older days once. Gives { state, dated? } to join to the sync, or null when there is
 * nothing to do. It never fails the sync: the play history is read whatever happens here.
 * `signIn` holds nintendo.js's { exchangeLink, mint, ua }.
 */
export async function parentalDays(account, ctx, signIn, { nickname = '', now = Date.now() } = {}) {
  const link = String(account.config.parental_sign_in_link || '').trim();
  let session = account.state?.parental_session_token || null;
  if (!link && !session) return null;
  const name = String(account.config.parental_player || '').trim();
  const last = account.state?.parental || {};
  if (last.player === name) {
    if (last.done) return null;
    if (last.at && now - last.at < AGAIN_MS && now >= last.at) { if (last.problem) ctx.warn?.(last.problem); return null; }
  }
  const state = { parental: { at: now, player: name } };
  const stop = (problem) => { ctx.warn?.(problem); state.parental.problem = problem; return { state }; };
  try {
    if (!session) {
      session = await signIn.exchangeLink(link, ctx, PARENTAL_APP);
      ctx.keepState?.({ parental_session_token: session }); // the link works once
    }
    state.parental_session_token = session;
    const tok = await signIn.mint(session, ctx, PARENTAL_APP);
    let bearer = tok.id || tok.access;
    const get = async (path, params = {}) => {
      const url = `${API}${path}${Object.keys(params).length ? `?${new URLSearchParams(params)}` : ''}`;
      const ask = () => ctx.http(url, { headers: headers(bearer, signIn.ua) }, { retries: 1 });
      try { return await ask(); } catch (err) {
        if ((err.status !== 401 && err.status !== 403) || bearer === tok.access) throw err;
        bearer = tok.access;
        return ask();
      }
    };
    const consoles = list((await get('/v3/actions/user/fetchOwnedDevices'))?.ownedDevices).map((d) => d.deviceId).filter((id) => typeof id === 'string' && id);
    if (!consoles.length) return stop('Nintendo older days: no console is linked to the Parental Controls app of this Nintendo Account. Link it in the app; it is checked again tomorrow.');
    const read = [];
    let whole = true; // every report the service listed was read
    for (const deviceId of consoles) {
      const rows = dailyRows(await get('/v2/actions/playSummary/fetchDailySummaries', { deviceId }));
      const latest = await get('/v2/actions/playSummary/fetchLatestMonthlySummary', { deviceId }).catch((err) => { if (err.status === 404) return null; throw err; });
      const months = list(latest?.available).map((m) => `${Number(m.year)}-${String(Number(m.month)).padStart(2, '0')}`).filter((m) => /^20\d\d-(0[1-9]|1[0-2])$/.test(m)).sort().reverse();
      for (const month of [...new Set(months)].slice(0, MAX_MONTHS)) {
        if (ctx.stopped?.()) return null;
        try {
          rows.push(...monthlyRows(await get('/v2/actions/playSummary/fetchMonthlySummary', { deviceId, year: month.slice(0, 4), month: month.slice(5), containLatest: 'false' })));
        } catch (err) {
          if (err.auth || err.rateLimited) throw err;
          if (err.status !== 404) whole = false; // (404: listed, and nothing in it)
        }
      }
      read.push(rows);
    }
    const all = read.flat();
    const { rows, names } = pickPlayer(all, { name, nickname });
    if (all.length && !rows.length) {
      return stop(`Nintendo older days: ${names.length > 1 || name ? `several people or another name are on this console (${names.join(', ')})` : 'the player has no name'}. Type your name on the console into the account's settings.`);
    }
    const mine = new Set(rows);
    const dated = datedFrom(read.map((r) => r.filter((x) => mine.has(x))));
    if (whole) state.parental.done = true;
    else for (const d of dated) d.from = null; // a month is missing: what is left may be from it
    return { state, dated };
  } catch (err) {
    if (err.status === 401 || err.status === 403) return stop('Nintendo older days: Nintendo refused the Parental Controls sign-in. Open that sign-in again from the account\'s settings.');
    return stop(`Nintendo older days: ${err instanceof ProviderError || err.status ? err.message : 'could not be read'}`);
  }
}
