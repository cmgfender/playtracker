// Play the helper on a Windows PC saw for itself (public/helper/windows.ps1): which game ran, from when to when.
// Battle.net, EA, Ubisoft, Riot, Amazon, Rockstar, Minecraft and games from no store have no record a program may
// read, so each sitting becomes a session of the one "PC games" account. A GOG or Epic game Galaxy counts is
// sent too: there its own total counts, and what was seen only says when. So is a Steam or Xbox game: with that
// account connected its own total counts, and without it the sitting is one more of "PC games".
import { HttpError } from '../util.js';
import { countedElsewhere, helperAccounts } from './galaxyhelper.js';
import { exactSession } from './sync/exact.js';
import { parseAccount } from './sync.js';
import { unmemoized } from './stats.js';
import { normalizeTitle } from './titles.js';

const MIN = 60_000;
/** The stores the helper tells apart, as a session's device names them. */
export const PC_STORE = { __proto__: null, gog: 'GOG', epic: 'Epic Games', battlenet: 'Battle.net', ea: 'EA', ubisoft: 'Ubisoft', riot: 'Riot', amazon: 'Amazon Games', rockstar: 'Rockstar', minecraft: 'Minecraft', steam: 'Steam', xbox: 'Xbox app', folder: null };
/** Accounts that count their own play and are asked what is on: what a PC saw is added to their answer. */
const ASKED = ['steam', 'xbox'];
const LAGS = 5 * 60_000; // how long such an account can still call a game running that the PC saw end
const MOST = 1000;
const HEARTBEAT_SEC = 300; // how often the helper says a game is still running
const STALE = 3 * HEARTBEAT_SEC * 1000;

const time = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** One game as the helper names it, or null. */
function gameOf(x) {
  if (!x || typeof x !== 'object' || !Object.hasOwn(PC_STORE, x.store) || typeof x.title !== 'string') return null;
  const title = x.title.replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, 300); // eslint-disable-line no-control-regex
  const id = (typeof x.game === 'string' && x.game.trim().slice(0, 150)) || normalizeTitle(title);
  return normalizeTitle(title) && id ? { store: x.store, title, id, galaxy: x.galaxy === true } : null;
}

/** What the PCs say about one Steam or Xbox account, for the answer that account gives itself (see sync.withPc). */
export function onPc(live, account, now = Date.now()) {
  const fresh = [...live.values()].filter((x) => now - x.at < HEARTBEAT_SEC * 1200);
  return {
    on: fresh.flatMap((x) => x.playing).filter((p) => p.account?.id === account.id).map((p) => ({ extId: p.g.id, title: p.g.title, ...(account.platform === 'xbox' ? { device: 'PC' } : {}) })),
    ended: [...live.values()].flatMap((x) => x.ended ?? []).filter((x) => x.id === account.id && now - x.at < LAGS).map((x) => x.ext),
  };
}

/**
 * `watch`: { sessions: [{ store, game, title, start, end, galaxy? }], playing: [{ store, game, title, start, galaxy? }], steam_user? },
 * times in ms by the PC's own clock. `live`: what each PC said it is playing, kept between messages.
 */
export async function watched({ db, sync }, watch, { key, skew = 0, live, now = Date.now(), withdraw = false }) {
  const list = (v, name) => {
    if (v == null) return [];
    if (!Array.isArray(v) || v.length > MOST) throw new HttpError(400, `${name} must be a list of at most ${MOST}`);
    return v;
  };
  const accounts = Object.fromEntries(helperAccounts(db).map((a) => [a.platform, a]));
  // (a game Galaxy counts is its store's; until that account is connected it is one more PC game)
  const asked = db.prepare(`SELECT * FROM accounts WHERE platform IN (${ASKED.map((p) => `'${p}'`).join(', ')}) ORDER BY id`).all().map(parseAccount);
  const user = typeof watch.steam_user === 'string' ? watch.steam_user : null;
  // (the account this PC plays Steam or Xbox with; null when that is somebody not in this library, or can't be told)
  const mine = (g) => {
    const all = asked.filter((a) => a.platform === g.store);
    if (g.store === 'steam' && user) { const known = all.filter((a) => a.state?.steamid64); if (known.length) return known.find((a) => String(a.state.steamid64) === user) ?? null; }
    return all.length === 1 ? all[0] : null;
  };
  const homeOf = (g) => (g.galaxy && accounts[g.store] ? g.store : asked.some((a) => a.platform === g.store) ? g.store : 'pcgames');
  const entryIn = (platform, g) => (platform === 'pcgames' ? `${g.store}:${g.id}` : ASKED.includes(platform) ? g.id
    : db.prepare('SELECT ext_id FROM entries WHERE account_id = ? AND ext_id = ?').get(accounts[platform].id, `${g.store}_${g.id}`)?.ext_id
      ?? db.prepare('SELECT e.ext_id FROM entries e JOIN games g ON g.id = e.game_id WHERE e.account_id = ? AND g.norm_title = ?').get(accounts[platform].id, normalizeTitle(g.title))?.ext_id ?? `${g.store}_${g.id}`);
  // (a GOG game started without Galaxy is in no record of GOG's; Epic counts its games wherever they start)
  const elsewhere = (g) => countedElsewhere(db, g.title, g.store === 'folder' ? undefined : g.store === 'minecraft' ? ['xbox'] : g.store === 'epic' ? ['epic'] : []);

  const sittings = []; const missing = new Set();
  for (const x of list(watch.sessions, 'sessions')) {
    const g = gameOf(x); const start = time(x?.start); const end = time(x?.end);
    if (!g || start == null || end == null) continue;
    const s = exactSession({ key: `${key}:${start}`, start: start + skew, end: end + skew, device: PC_STORE[g.store] }, now);
    if (s) sittings.push({ g, s, platform: homeOf(g) });
  }
  const playing = [];
  for (const x of list(watch.playing, 'playing')) {
    const g = gameOf(x); const start = time(x?.start);
    if (g && start != null) playing.push({ g, start: Math.min(now, start + skew), platform: homeOf(g) });
  }

  // ---------- what is running now ----------
  for (const x of [...sittings, ...playing]) x.account = ASKED.includes(x.platform) ? mine(x.g) : accounts[x.platform];
  const before = live.get(key);
  const ended = [...(before?.ended ?? []), ...sittings.filter((x) => ASKED.includes(x.platform) && x.account).map((x) => ({ id: x.account.id, ext: x.g.id, at: x.s.end }))].filter((x) => now - x.at < LAGS);
  // A report belongs to the linked account at the time of the sighting. Do not hold
  // account configuration in memory or lend an old sighting to a replacement account.
  if (withdraw) live.delete(key);
  else live.set(key, { at: now, playing: playing.filter(p => p.account?.enabled).map(p => ({ ...p, account: { id: p.account.id } })), ended });
  for (const [k, x] of live) if (now - x.at > STALE) live.delete(k);
  const all = [...live.values()].flatMap((x) => x.playing);
  for (const a of Object.values(accounts)) {
    if (!sync.presenceEnabled(a)) continue;
    const on = all.filter((p) => p.account.id === a.id && !(a.platform === 'pcgames' && elsewhere(p.g))).map((p) => ({ extId: entryIn(a.platform, p.g), title: p.g.title, device: PC_STORE[p.g.store], start: p.start }));
    const open = db.prepare('SELECT 1 FROM presence WHERE account_id = ? AND ended_at IS NULL').get(a.id);
    if (!on.length && !open) continue;
    sync.pushPresence(a, on, HEARTBEAT_SEC);
    // (the PC knows to the second when the game started and ended; presence only knows when it was told)
    for (const p of on) unmemoized(db, db.prepare('UPDATE presence SET started_at = ?1 WHERE account_id = ?2 AND ext_id = ?3 AND ended_at IS NULL AND session_id IS NULL AND started_at > ?1').run(p.start, a.id, p.extId));
  }
  for (const a of asked) {
    const on = playing.filter((p) => p.account?.id === a.id);
    if (!sync.presenceEnabled(a) || !(on.length || [...(before?.playing ?? []), ...sittings].some((x) => x.account?.id === a.id))) continue;
    sync.seenOnPc(a, now);
    for (const p of on) unmemoized(db, db.prepare('UPDATE presence SET started_at = ?1 WHERE account_id = ?2 AND ext_id = ?3 AND ended_at IS NULL AND session_id IS NULL AND started_at > ?1').run(p.start, a.id, p.g.id));
  }
  // A local control change is not a check-in from the PC.
  if (withdraw) return { account: null, missing };
  for (const { g, s, platform, account: a } of sittings) {
    if (platform === 'pcgames' || !a || !sync.presenceEnabled(a)) continue;
    const ext = entryIn(platform, g);
    // (Vestigo was away while it ran, or the account hides what it plays: nobody else saw this sitting)
    if (!db.prepare('SELECT 1 FROM presence WHERE account_id = ?1 AND ext_id = ?2 AND started_at < ?4 AND COALESCE(ended_at, last_seen_at) > ?3').get(a.id, ext, s.start, s.end)) {
      unmemoized(db, db.prepare('INSERT INTO presence(account_id, ext_id, title, started_at, last_seen_at, ended_at, device) VALUES (?, ?, ?, ?, ?, ?, ?)').run(a.id, ext, g.title, s.start, s.end, s.end, platform === 'xbox' ? 'PC' : null));
      continue;
    }
    // (a part of it the account has counted already: only its end is still open)
    unmemoized(db, db.prepare('UPDATE presence SET last_seen_at = ?1, ended_at = ?1 WHERE account_id = ?2 AND ext_id = ?3 AND session_id > 0 AND ended_at IS NOT NULL AND started_at < ?1 AND ended_at > ?1').run(s.end, a.id, ext));
    unmemoized(db, db.prepare(`UPDATE presence SET started_at = ?1, last_seen_at = MIN(last_seen_at, ?2), ended_at = ?2 WHERE id = (SELECT id FROM presence WHERE account_id = ?3 AND ext_id = ?4 AND ended_at IS NOT NULL
      AND session_id IS NULL AND started_at < ?2 AND ended_at > ?1 ORDER BY id DESC LIMIT 1)`).run(s.start, s.end, a.id, ext));
  }

  // ---------- what was played ----------
  const account = accounts.pcgames; const items = new Map();
  for (const { g, s, platform } of sittings) {
    if (platform !== 'pcgames') continue;
    if (!account) { missing.add(normalizeTitle(g.title)); continue; }
    if (!account.enabled || elsewhere(g)) continue;
    const extId = entryIn('pcgames', g);
    if (!items.has(extId)) items.set(extId, { extId, title: g.title, sessions: [] });
    items.get(extId).sessions.push(s);
  }
  if (!account) return { account: null, missing };
  if (!account.enabled) return { account: { platform: 'pcgames', games: 0, paused: true }, missing };
  let added = 0;
  if (items.size) {
    const have = db.prepare('SELECT playtime_min, last_played_at FROM entries WHERE account_id = ? AND ext_id = ?');
    const res = await sync.report(account.id, [...items.values()].map((it) => {
      const e = have.get(account.id, it.extId);
      return { ...it, playtimeMin: (e?.playtime_min || 0) + it.sessions.reduce((n, s) => n + s.minutes, 0), lastPlayedAt: Math.max(e?.last_played_at || 0, ...it.sessions.map((s) => s.end)) };
    }));
    added = res.minutes_added;
  } else if (!account.last_sync_at || now - account.last_sync_at > 9 * MIN) sync.noNews(account.id, now);
  return { account: { platform: 'pcgames', games: db.prepare('SELECT COUNT(*) n FROM entries WHERE account_id = ?').get(account.id).n, new_minutes: added }, missing };
}
