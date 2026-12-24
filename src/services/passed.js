// Games that keep being the first pick and are never taken up. Passing over one four days running is an
// answer too, only a quiet one: it moves down a little, and gets another chance after six weeks.
//
// Home says which main pick was on screen (public/suggest.js); a game counts once a day. Opening it,
// logging play on it or saying anything about it starts it over.
// Kept in one setting: { "12": [days, "2026-12-24"] }.
import { HttpError, toInt } from '../util.js';
import { dayKey, parseDay } from './stats.js';
import { tonight } from './tonight.js';

export const PASSED = 'suggest_seen';
const AFTER = 4; // days as the first pick before it moves
const STEP = 0.03; // of a 0..1 score, for each day from then on
const MOST = 0.12;
const FORGET = 42; // days
const KEEP = 300;

function kept(db, now) {
  let raw;
  try { raw = JSON.parse(db.prepare('SELECT value FROM settings WHERE key = ?').get(PASSED)?.value || '{}'); } catch { return new Map(); }
  const from = dayKey(now - FORGET * 86_400_000);
  return new Map(Object.entries(raw || {}).filter(([id, v]) => /^[1-9]\d*$/.test(id) && Array.isArray(v) && v[0] > 0 && v[1] >= from && Number.isFinite(parseDay(v[1]))).map(([id, v]) => [Number(id), v]));
}

/** Games passed over often enough to move down: game id -> { days, less (off a 0..1 score) }. */
export function passedOver(db, now = Date.now()) {
  return new Map([...kept(db, now)].filter(([, [days]]) => days >= AFTER)
    .map(([id, [days]]) => [id, { days, less: Math.min(MOST, STEP * (days - AFTER + 1)) }]));
}

/** seen: this game was the main pick on screen. opened: it got a closer look, so its count starts over. */
export function recordSeen(db, settings, body, now = Date.now()) {
  const id = toInt(body?.game_id);
  if (!(id > 0) || !['seen', 'opened'].includes(body?.what)) throw new HttpError(400, 'game_id and what (seen or opened)');
  if (!db.prepare('SELECT 1 FROM games WHERE id = ?').get(id)) throw new HttpError(404, 'No such game');
  // "Not in the mood" is on: tonight's first pick is not the usual one
  if (body.what === 'seen' && tonight(db, now)) return { ok: true };
  const all = kept(db, now);
  const [days, last] = all.get(id) || [0, ''];
  const today = dayKey(now);
  if (body.what === 'seen' ? last === today : !days) return { ok: true };
  all.delete(id);
  if (body.what === 'seen') all.set(id, [days + 1, today]);
  settings.set({ [PASSED]: Object.fromEntries([...all].sort(([, a], [, b]) => a[1].localeCompare(b[1])).slice(-KEEP)) });
  return { ok: true };
}

/** Not in the mood for it tonight: that it was shown today does not count against it. */
export function forgetToday(db, settings, id, now = Date.now()) {
  const all = kept(db, now);
  const [days, last] = all.get(id) || [];
  if (last !== dayKey(now)) return;
  if (days > 1) all.set(id, [days - 1, last]); else all.delete(id);
  settings.set({ [PASSED]: Object.fromEntries(all) });
}
