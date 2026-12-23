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

/**
 * What a typed sign-in is known by, to tell a second one for the same account: the person's name there,
 * or for a service that asks for none, each key or token itself. Any one in common is enough.
 */
export function signInKeys(platform, config) {
  const p = providers[platform];
  if (!p || p.push) return [];
  const has = (k) => String(config?.[k] ?? '').trim();
  let place = has('url'); try { place = baseUrl(place).toLowerCase(); } catch { /* as typed */ }
  if (platform === 'steam') { const id = steamProfile(config?.steam_id); return id ? [id] : []; }
  if (has('username')) return [`${place} ${has('username').toLowerCase()}`];
  if (platform === 'activitywatch') return [`${place} ${has('programs')}`]; // (another list of games is an account of its own)
  return p.fields.filter((f) => f.type === 'password' && has(f.key)).map((f) => `${place} ${f.key} ${has(f.key)}`);
}

/** What makes two accounts one: Steam names the account (its SteamID); the others' sign-ins only match when typed twice. */
function identity(a) {
  if (providers[a.platform]?.push) return ''; // a push account (Custom, Playnite) is whatever its owner sends: never folded
  let cfg; try { cfg = JSON.parse(a.config || '{}'); } catch { return ''; }
  if (a.platform === 'steam') { const id = steamProfile(cfg.steam_id); return id ? `steam|${id}` : ''; }
  const vals = Object.keys(cfg).sort().map((k) => [k, String(cfg[k] ?? '').trim()]).filter(([, v]) => v);
  return vals.length ? `${a.platform}|${JSON.stringify(vals)}` : '';
}

/** Groups of accounts that are one account: [{ keep, twins: [ids], platform, name }], oldest kept. */
export function duplicateAccounts(db) {
  const by = new Map();
  for (const a of db.prepare('SELECT id, platform, name, config, created_at FROM accounts ORDER BY created_at, id').all()) {
    const k = identity(a);
    if (!k) continue;
    if (!by.has(k)) by.set(k, []);
    by.get(k).push(a);
  }
  return [...by.values()].filter((g) => g.length > 1).map((g) => ({ keep: g[0].id, twins: g.slice(1).map((a) => a.id), platform: g[0].platform, name: g[0].name }));
}

const label = (g) => `Folded ${g.twins.length + 1} ${providers[g.platform]?.label || g.platform} accounts that were one account into "${g.name}": every hour counted once`;

/** Fold one group (see duplicateAccounts). dryRun: measured and rolled back. Returns correction()'s answer. */
export function foldAccounts(db, g, { dryRun = false } = {}) {
  const ids = [g.keep, ...g.twins];
  const entries = db.prepare(`SELECT id FROM entries WHERE account_id IN (${ids.map(() => '?').join(',')})`).all(...ids).map((r) => r.id);
  return correction(db, { kind: 'merge-accounts', label: label(g), dryRun, scope: { entries, accounts: ids, deep: true } }, () => {
    let moved = 0; let dropped = 0;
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
    pruneEmptyGames(db);
    return { keep: g.keep, folded: g.twins, moved, dropped };
  });
}

/**
 * Fold every group. Run once when the server starts (settings.accounts_folded marks it done, so a
 * fold undone in Recent fixes is not made again), and on demand from the API.
 */
export function foldDuplicateAccounts(db, { dryRun = false, log = null } = {}) {
  const out = [];
  for (const g of duplicateAccounts(db)) {
    const r = foldAccounts(db, g, { dryRun });
    out.push(dryRun ? r : { ...r.result, change: r.change });
    if (!dryRun) log?.info?.(`Folded accounts ${g.twins.join(', ')} into ${g.keep} (${g.platform}): ${r.result.moved} copies moved, ${r.result.dropped} counted twice dropped`);
  }
  return out;
}
