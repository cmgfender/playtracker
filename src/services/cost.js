// =====================================================================
// What an hour cost. You say what you paid for a game, or what a subscription costs a month; the
// hours are the ones Vestigo already counts.
//
//   - a game you paid for: what you paid, over all its counted hours;
//   - a subscription: its monthly price for each month in which you played a game you have through
//     it, over the hours of those games. Months you paid for and played nothing in are not seen:
//     Vestigo does not know when you subscribed, and does not guess.
//
// Money is kept in hundredths (cents, pence): never a fraction of one.
// =====================================================================
import { HttpError } from '../util.js';

export const PAID_MAX = 100_000; // in whole units of the currency: a typed slip, not a price
export const SUB_NAME_MAX = 60;

/** A typed amount (12, "12.50", "12,50") in hundredths; null for nothing. Throws a 400 on anything else. */
export function cents(v, what = 'The amount') {
  if (v == null || (typeof v === 'string' && !v.trim())) return null;
  const s = typeof v === 'number' ? String(v) : typeof v === 'string' ? v.trim().replace(',', '.') : '';
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(s)) throw new HttpError(400, `${what} must be a number like 59.99.`);
  const n = Math.round(Number(s) * 100);
  if (n > PAID_MAX * 100) throw new HttpError(400, `${what} can be ${PAID_MAX.toLocaleString('en-US')} at most.`);
  return n;
}
export const money = (c) => (c == null ? null : c / 100);
const perHour = (c, minutes) => (c != null && minutes >= 1 ? Math.round(c / (minutes / 60)) / 100 : null);
/** The key a subscription is found by: its name, whatever the capitals and spaces. */
export const subKey = (name) => String(name ?? '').replace(/\s+/g, ' ').trim().toLowerCase();

/** The subscriptions you gave a price: { key: { name, monthly (hundredths) } }. */
export function subscriptions(settings) {
  const s = settings.get('subscriptions');
  // (a plain list of its own keys: a subscription named "constructor" finds nothing it was not given)
  const out = Object.create(null);
  if (s && typeof s === 'object' && !Array.isArray(s)) for (const [k, v] of Object.entries(s)) if (v && typeof v.name === 'string' && Number.isInteger(v.monthly) && v.monthly >= 0) out[k] = { name: v.name, monthly: v.monthly };
  return out;
}
/** Give a subscription a monthly price, or take it away (monthly null). Returns them all. */
export function setSubscription(settings, name, monthly) {
  if (name != null && typeof name !== 'string') throw new HttpError(400, 'The name must be text.');
  const shown = String(name ?? '').replace(/\s+/g, ' ').trim();
  if (!shown) throw new HttpError(400, 'Name the subscription.');
  if (shown.length > SUB_NAME_MAX) throw new HttpError(400, `Keep the name to ${SUB_NAME_MAX} characters.`);
  const c = cents(monthly, 'The monthly price');
  const all = subscriptions(settings);
  if (c == null) delete all[subKey(shown)]; else all[subKey(shown)] = { name: shown, monthly: c };
  settings.set({ subscriptions: { ...all } });
  return all;
}
export const currencyOf = (settings) => (/^[A-Z]{3}$/.test(settings.get('currency') || '') ? settings.get('currency') : 'USD');

/**
 * { currency, games: [{ id, title, cover_url, paid, minutes, per_hour | null (under a minute played) }]
 * (dearest hour first, unplayed last), bought: { games, paid, minutes, per_hour },
 * subscriptions: [{ name, monthly | null (no price given), months, cost | null, minutes, games, per_hour | null }] }.
 * A game hidden from the library is listed and counted like any other; a copy that does not count adds no hours.
 */
export function costOverview(db, settings) {
  const games = db.prepare(`SELECT g.id, g.title, g.cover_url, g.paid,
      COALESCE((SELECT SUM(e.playtime_min) FROM entries e WHERE e.game_id = g.id AND e.excluded = 0), 0) minutes
    FROM games g WHERE g.paid IS NOT NULL`).all().map((g) => ({ id: g.id, title: g.title, cover_url: g.cover_url, paid: money(g.paid), minutes: g.minutes, per_hour: perHour(g.paid, g.minutes), cents: g.paid }));
  games.sort((a, b) => (a.per_hour == null) - (b.per_hour == null) || (b.per_hour ?? 0) - (a.per_hour ?? 0) || b.paid - a.paid || a.id - b.id);
  const paid = games.reduce((n, g) => n + g.cents, 0); const minutes = games.reduce((n, g) => n + g.minutes, 0);
  const priced = subscriptions(settings);
  // each subscription's games, the months with play on any of them, and their hours (its spellings are
  // brought together here: SQLite's LOWER leaves accented letters as they are)
  const found = new Map();
  for (const r of db.prepare(`SELECT have_via name, COUNT(*) games FROM games
    WHERE have = 'subscription' AND have_via IS NOT NULL GROUP BY have_via ORDER BY have_via`).all()) {
    const key = subKey(r.name);
    const s = found.get(key) || { name: r.name, games: 0, months: new Set(), minutes: 0 };
    s.games += r.games;
    found.set(key, s);
  }
  // Start at the games on plans and use play_days_game for just their days.
  // A library without subscriptions needs no history walk at all.
  const months = found.size ? db.prepare(`SELECT g.have_via name, substr(d.day, 1, 7) month, SUM(d.minutes) minutes FROM games g
    CROSS JOIN play_days d ON d.game_id = g.id WHERE d.excluded = 0 AND g.have = 'subscription' AND g.have_via IS NOT NULL GROUP BY 1, 2`).all() : [];
  for (const r of months) {
    const s = found.get(subKey(r.name));
    s.months.add(r.month);
    s.minutes += r.minutes;
  }
  const subs = [...found].map(([key, s]) => {
    const p = priced[key];
    const cost = p ? p.monthly * s.months.size : null;
    return { name: p?.name || s.name, monthly: money(p?.monthly ?? null), months: s.months.size, cost: money(cost), minutes: Math.round(s.minutes), games: s.games, per_hour: perHour(cost, s.minutes) };
  }).sort((a, b) => (b.cost ?? -1) - (a.cost ?? -1) || a.name.localeCompare(b.name));
  return {
    currency: currencyOf(settings),
    games: games.map(({ cents: _c, ...g }) => g),
    bought: { games: games.length, paid: money(paid), minutes, per_hour: perHour(paid, minutes) },
    subscriptions: subs,
  };
}
