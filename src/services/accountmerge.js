// =====================================================================
// Accounts linked twice (audit WEB-2: a double click on "Connect & import", or a retry on a slow
// network, made two accounts for one sign-in, and every hour counted twice). They are folded into
// one: the oldest stays, the copies only a later twin has move to it, and a copy both have is kept
// once (the twin's is the same platform total, counted again). Kept in the fix journal: Recent fixes
// can undo it, which puts the second account and its copies back.
// =====================================================================
import { correction } from './changes.js';
import { pruneEmptyGames } from './library.js';
import { providers } from '../providers/index.js';
import { baseUrl } from '../providers/address.js';
import { sensorsOf } from '../providers/homeassistant.js';
import { identityOf } from '../providers/serveruser.js';
import { safeJson } from '../util.js';

// Keep the high water mark in the database, including across restarts and
// upgrades where older accounts predate the counter.
export function accountWatermark(db) {
  const row=db.prepare("SELECT value FROM settings WHERE key='last_account_id'").get();
  const prior=Number(row?.value);
  return Math.max(Number.isSafeInteger(prior) ? prior : 0,db.prepare('SELECT COALESCE(MAX(id),0) n FROM accounts').get().n);
}
export function reserveAccountId(db,id) {
  db.prepare("INSERT OR REPLACE INTO settings(key,value) VALUES ('last_account_id',?)").run(String(id));
}

// A key authorizes access. The profile, supplied as a URL, name or ID,
// identifies the account. Match the URL forms accepted by the provider.
export function steamProfile(value) {
  const raw=String(value ?? '').trim().toLowerCase();
  return raw.match(/steamcommunity\.com\/(?:id|profiles)\/([^/?#]+)/)?.[1] || raw;
}

const has = (config, k) => String(config?.[k] ?? '').trim();
/** The address of an account's own server, however it was typed. */
function place(config) {
  const url = has(config, 'url');
  try { return baseUrl(url).toLowerCase(); } catch { return url; }
}

/**
 * What a typed sign-in is known by, to tell a second one for the same account: the person's name there,
 * or for a service that asks for none, each key or token itself. Any one in common is enough.
 */
export function signInKeys(platform, config) {
  const p = providers[platform];
  if (!p || p.push) return [];
  const typed = (k) => has(config, k);
  const at = place(config);
  if (platform === 'steam') { const id = steamProfile(config?.steam_id); return id ? [id] : []; }
  if (typed('username')) return [`${at} ${typed('username').toLowerCase()}`];
  if (platform === 'activitywatch') return [`${at} ${typed('programs')}`]; // (another list of games is an account of its own)
  // (one Home Assistant can watch several people, all under one token: an account is the sensors it reads)
  if (platform === 'homeassistant') return sensorsOf(config?.sensors).map((s) => `${at} ${s.entity}`);
  return p.fields.filter((f) => f.type === 'password' && typed(f.key)).map((f) => `${at} ${f.key} ${typed(f.key)}`);
}

// where each service's first reply says who the player is (kept in the account's state)
const PLAYER = { xbox: 'xuid', steam: 'steamid64', psn: 'account_id', nintendo: 'nintendo_user', retroachievements: 'ulid', romm: 'romm_user', gamevault: 'gamevault_user', lichess: 'user_id', guildwars2: 'gw2_id', questarr: 'questarr_user', gamescrobbler: 'gamescrobbler_user', chesscom: 'user_id', tetrio: 'user_id', drop: 'drop_user', gaseous: 'gaseous_user', onlinego: 'user_id', tachi: 'user_id', lishogi: 'user_id', itch: 'itch_user', gog: 'galaxy_user', epic: 'galaxy_user' };

/** The player an account is signed in as, as its platform names them, or null while that is not known. */
export const playerOf = ({ platform, state }) => { const id = state?.[PLAYER[platform]]; return id ? String(id) : null; };

/** The same, to compare accounts here. Each self-hosted server numbers its own users, so its address belongs to it. */
function playerKey(a) {
  const id = playerOf(a);
  if (!id || !has(a.config, 'url')) return id;
  return `${place(a.config)} ${id.split(':')[0]}`; // (the rest is when the user was made: see serverUser)
}

/** Other accounts of this platform signed in as the same player, oldest first. */
export function samePlayer(db, a) {
  const key = playerKey(a);
  if (!key) return [];
  return db.prepare('SELECT * FROM accounts WHERE platform = ? AND id IS NOT ? ORDER BY id').all(a.platform, a.id ?? null)
    .map((o) => ({ ...o, config: safeJson(o.config, {}), state: safeJson(o.state, {}) }))
    .filter((o) => playerKey(o) === key);
}

/**
 * Accounts of this platform that are plainly another player's or another device's: both are known by
 * their player and it is not the same one, or by the address of their own server and it is another.
 */
export function othersHere(db, a) {
  const key = playerKey(a);
  const at = place(a.config);
  const sensors = a.platform === 'homeassistant' ? new Set(signInKeys(a.platform, a.config)) : null;
  return db.prepare('SELECT id, platform, config, state FROM accounts WHERE platform = ? AND id IS NOT ?').all(a.platform, a.id ?? null)
    .filter((row) => {
      const o = { ...row, config: safeJson(row.config, {}), state: safeJson(row.state, {}) };
      const theirs = playerKey(o);
      if (key && theirs) return key !== theirs;
      const there = place(o.config);
      if (sensors) {
        const other = signInKeys(o.platform, o.config);
        return sensors.size > 0 && other.length > 0 && !other.some(k => sensors.has(k));
      }
      return !!at && !!there && at !== there;
    }).map((o) => o.id);
}

/**
 * The account that already counts this one's hours, if any. A new token looks like a new account until
 * the platform says whose it is. Of two linked before this was checked one goes on: the one with games,
 * then the one that is not paused, then the oldest.
 */
export function countedBy(db, a) {
  const twins = samePlayer(db, a);
  if (!twins.length) return null;
  const games = db.prepare('SELECT 1 FROM entries WHERE account_id = ? LIMIT 1');
  const rank = (o) => [games.get(o.id) ? 0 : 1, o.enabled ? 0 : 1, o.id];
  const before = (x, y) => { const k = x.findIndex((v, n) => v !== y[n]); return k >= 0 && x[k] < y[k]; };
  const mine = rank(a);
  return twins.find((o) => before(rank(o), mine)) || null;
}

/** Why an account signed in as a player who is already here is not read. */
export const connectedTwice = (provider, twin) => `This is the ${provider.label} account already connected as “${twin.name}”, so nothing was added: its hours would count twice. ${twin.enabled ? `To connect another account, sign in to ${provider.label} as that person first. To renew “${twin.name}”, edit it instead.` : `“${twin.name}” is paused. Resume it to go on.`}`;

/** What makes two accounts one: Steam names the account (its SteamID); the others' sign-ins only match when typed twice. */
function identity(a) {
  if (providers[a.platform]?.push) return ''; // a push account (Custom, Playnite) is whatever its owner sends: never folded
  let cfg; try { cfg = JSON.parse(a.config || '{}'); } catch { return ''; }
  if (a.platform === 'steam') { const id = steamProfile(cfg.steam_id); return id ? `steam|${id}` : ''; }
  if (!signInKeys(a.platform, cfg).length) return ''; // (options alone say nothing of whose it is)
  const vals = Object.keys(cfg).sort().map((k) => [k, String(cfg[k] ?? '').trim()]).filter(([, v]) => v);
  return vals.length ? `${a.platform}|${JSON.stringify(vals)}` : '';
}

/**
 * Groups of accounts that are one account: [{ keep, twins: [ids], platform, name }], oldest kept.
 * Whose account it is decides. The same settings only say so while a player is not known: two people's
 * accounts are never one, whatever was typed.
 */
export function duplicateAccounts(db) {
  let groups = [];
  for (const a of db.prepare('SELECT id, platform, name, config, state, created_at FROM accounts ORDER BY created_at, id').all()) {
    const player = playerKey({ platform: a.platform, config: safeJson(a.config, {}), state: safeJson(a.state, {}) });
    const typed = identity(a);
    if (!player && !typed) continue;
    let mine = { platform: a.platform, player, typed: new Set(typed ? [typed] : []), rows: [a] };
    const joins = (g) => g.platform === a.platform && (g.player && mine.player ? g.player === mine.player : [...mine.typed].some((t) => g.typed.has(t)));
    // (it can link two groups: one by its player, one by what was typed. The player's goes first)
    for (const g of groups.filter(joins).sort((x, y) => (y.player === player) - (x.player === player))) {
      if (!joins(g)) continue;
      groups = groups.filter((o) => o !== g);
      mine = { ...mine, player: mine.player || g.player, typed: new Set([...g.typed, ...mine.typed]), rows: [...g.rows, ...mine.rows] };
    }
    groups.push(mine);
  }
  const age = (x, y) => x.created_at - y.created_at || x.id - y.id;
  return groups.filter((g) => g.rows.length > 1).map((g) => g.rows.sort(age))
    .sort((x, y) => age(x[0], y[0]))
    .map(([keep, ...twins]) => ({ keep: keep.id, twins: twins.map((t) => t.id), platform: keep.platform, name: keep.name }));
}

const label = (g) => `Folded ${g.twins.length + 1} ${providers[g.platform]?.label || g.platform} accounts that were one account into "${g.name}": every hour counted once`;

/** The newest twin's sign-in, for when the one that stays no longer signs in or is paused. */
function newerSignIn(db, g) {
  const row = db.prepare('SELECT config, state, enabled, last_status FROM accounts WHERE id = ?');
  const kept = row.get(g.keep);
  const twin = g.twins.map((id) => row.get(id)).reverse().find((t) => t.enabled);
  if (!twin || (kept.enabled && kept.last_status !== 'error')) return null;
  const state = safeJson(kept.state, {});
  // (Xbox signs in with the key alone: its state is what was read so far)
  if (g.platform === 'xbox') delete state.rate_limited_until;
  return { config: twin.config, state: JSON.stringify(g.platform === 'xbox' ? state : identityOf(providers[g.platform], state)) };
}

/** Fold one group (see duplicateAccounts). dryRun: measured and rolled back. Returns correction()'s answer. */
export function foldAccounts(db, g, { dryRun = false } = {}) {
  const ids = [g.keep, ...g.twins];
  const entries = db.prepare(`SELECT id FROM entries WHERE account_id IN (${ids.map(() => '?').join(',')})`).all(...ids).map((r) => r.id);
  return correction(db, { kind: 'merge-accounts', label: label(g), dryRun, scope: { entries, accounts: ids, deep: true } }, () => {
    let moved = 0; let dropped = 0;
    const fresh = newerSignIn(db, g);
    const kept = db.prepare('SELECT id FROM entries WHERE account_id = ? AND ext_id = ?');
    for (const twin of g.twins) {
      for (const e of db.prepare('SELECT id, ext_id FROM entries WHERE account_id = ?').all(twin)) {
        if (kept.get(g.keep, e.ext_id)) { db.prepare('DELETE FROM entries WHERE id = ?').run(e.id); dropped++; } else { db.prepare('UPDATE entries SET account_id = ? WHERE id = ?').run(g.keep, e.id); moved++; }
      }
      // the twin's sync history joins the account kept; its API budget and presence are its own
      db.prepare('UPDATE syncs SET account_id = ? WHERE account_id = ?').run(g.keep, twin);
      db.prepare('DELETE FROM api_usage WHERE account_id = ?').run(twin);
      reserveAccountId(db,accountWatermark(db));
      db.prepare('DELETE FROM accounts WHERE id = ?').run(twin);
    }
    if (fresh) db.prepare('UPDATE accounts SET config = ?, state = ?, enabled = 1, last_status = NULL, last_error = NULL WHERE id = ?').run(fresh.config, fresh.state, g.keep);
    pruneEmptyGames(db);
    return { keep: g.keep, folded: g.twins, moved, dropped };
  });
}

/**
 * Fold every group. Run once when the server starts (settings.accounts_folded marks it done, so a
 * fold undone in Recent fixes is not made again), and on demand from the API.
 */
export function foldDuplicateAccounts(db, { dryRun = false, log = null, keep = null } = {}) {
  const out = [];
  for (const g of duplicateAccounts(db)) {
    if (keep != null && g.keep !== keep) continue;
    const r = foldAccounts(db, g, { dryRun });
    out.push(dryRun ? r : { ...r.result, change: r.change });
    if (!dryRun) log?.info?.(`Folded accounts ${g.twins.join(', ')} into ${g.keep} (${g.platform}): ${r.result.moved} copies moved, ${r.result.dropped} counted twice dropped`);
  }
  return out;
}
