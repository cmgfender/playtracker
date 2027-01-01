// What the GOG Galaxy helper on a PC sends (public/helper/galaxy.ps1), turned into reports for the GOG
// and the Epic account (providers/galaxy.js). The helper copies a few columns of Galaxy's database; who
// played, which entries are extras and what each game is called is worked out here, by the same reading
// as a database chosen by hand (galaxy.js).
import { createHash } from 'node:crypto';
import { HttpError } from '../util.js';
import { galaxy } from './galaxy.js';
import { unmemoized } from './stats.js';
import { parseAccount } from './sync.js';

const MIN = 60_000;
export const STORES = ['gog', 'epic'];
const MOST_ROWS = 60_000;
// "the helper looks every ten minutes": a total that grew between two looks this close grew just now
const CLOSE_MS = 25 * MIN;

export const helperAccounts = (db) => db.prepare("SELECT * FROM accounts WHERE platform IN ('gog', 'epic') ORDER BY id").all().map(parseAccount);

/** The sent tables, as galaxy.js asks an open database for them. */
function tables(body) {
  const list = (k) => {
    const v = body[k] ?? [];
    if (!Array.isArray(v) || v.length > MOST_ROWS) throw new HttpError(400, `${k} must be a list of at most ${MOST_ROWS} rows`);
    return v.filter((x) => x && typeof x === 'object' && !Array.isArray(x) && typeof x.key === 'string' && x.key.length < 200 && /^(?:gog|epic)_./.test(x.key));
  };
  const user = (x) => (x.user == null || x.user === '' ? null : String(x.user));
  const rows = {
    gamepiecetypes: ['title', 'originalTitle'].map((type) => ({ id: type, type })),
    gametimes: list('times').map((x) => ({ userid: user(x), releasekey: x.key, minutesingame: x.minutes })),
    lastplayeddates: list('played').map((x) => ({ userid: user(x), gamereleasekey: x.key, lastplayeddate: x.at })),
    gamepieces: list('names').map((x) => ({ userid: user(x), releasekey: x.key, gamepiecetypeid: x.type, value: x.value })),
    releaseproperties: list('extras').map((x) => ({ releasekey: x.key, isdlc: 1 })),
  };
  return { rows: (name) => rows[name] || [] };
}

/**
 * When a play ended. Galaxy does not say whether its "last played" is a game's start or its end, so the
 * first sitting of half an hour or more that grew between two close looks settles it: the sitting
 * ended within that gap. Until then it is taken as the end.
 */
function readDates(items, before, now, means) {
  for (const it of items) {
    const e = before.get(it.extId);
    const grew = e ? it.playtimeMin - e.reading : 0;
    if (!e || !it.lastPlayedAt || grew < 30 || now - e.last_synced_at > CLOSE_MS) continue;
    const within = (t) => t >= e.last_synced_at - 5 * MIN && t <= now + 5 * MIN;
    const asEnd = within(it.lastPlayedAt); const asStart = within(it.lastPlayedAt + grew * MIN);
    if (asEnd !== asStart) means = asEnd ? 'end' : 'start';
  }
  if (means === 'start') {
    for (const it of items) {
      const e = before.get(it.extId);
      if (!e || !it.lastPlayedAt) continue;
      const grew = it.playtimeMin - e.reading;
      // (a launch without its minutes yet: the game is running, or was closed at once)
      it.lastPlayedAt = grew > 0 ? Math.min(now, it.lastPlayedAt + grew * MIN) : e.last_played_at ?? it.lastPlayedAt;
    }
  }
  return means;
}

/** One message from a PC. `key`: the helper's key that sent it, by its number (0: sent by hand with another token). */
export async function galaxyReport({ db, sync }, body, key = 0) {
  const now = Date.now();
  const accounts = helperAccounts(db);
  const known = accounts.map((a) => a.state?.galaxy_user).find(Boolean) || null;
  const read = galaxy(tables(body), known);
  if (known && read.person && read.person !== known) throw new HttpError(409, 'GOG Galaxy on this PC is signed in as somebody else than before. Nothing was changed. To track this person instead, disconnect GOG in Vestigo and connect it again.', { code: 'other_person' });
  const found = Object.fromEntries(STORES.map((s) => [s, read.rows.filter((r) => r.platform === s)]));
  const out = [];
  for (const a of accounts) {
    const games = found[a.platform];
    if (!a.enabled) { out.push({ platform: a.platform, games: games.length, paused: true }); continue; }
    const mine = (x) => createHash('sha256').update(JSON.stringify(x)).digest('hex').slice(0, 24);
    const digest = mine(games.map((g) => [g.release, g.title, g.playtime_minutes, g.last_played ?? null]).sort((x, y) => (x[0] < y[0] ? -1 : 1)));
    const was = a.state?.galaxy || {};
    let means = was.means || null;
    if (a.last_sync_at && was.seen?.[key] === digest) {
      sync.noNews(a.id, now);
      out.push({ platform: a.platform, games: games.length, new_minutes: 0 });
    } else {
      // (a game counts from the highest this PC or another one said: see the high-water mark in sync.js)
      const before = new Map(db.prepare(`SELECT ext_id, last_played_at, last_synced_at, COALESCE((SELECT playtime_min FROM snapshots s WHERE s.entry_id = e.id ORDER BY s.id DESC LIMIT 1), 0) reading
        FROM entries e WHERE account_id = ?`).all(a.id).map((e) => [e.ext_id, e]));
      const items = games.map((g) => ({ extId: g.release, title: g.title, playtimeMin: g.playtime_minutes, lastPlayedAt: g.last_played ? Date.parse(g.last_played) : null }));
      means = readDates(items, before, now, means);
      const res = await sync.report(a.id, items);
      out.push({ platform: a.platform, games: games.length, new_minutes: res.minutes_added });
    }
    if (sync.account(a.id)) {
      const keys = new Set(db.prepare("SELECT id FROM api_tokens WHERE scope = 'helper'").all().map((t) => String(t.id)));
      const seen = Object.fromEntries(Object.entries({ ...was.seen, [key]: digest }).filter(([k]) => k === String(key) || keys.has(k)));
      unmemoized(db, db.prepare("UPDATE accounts SET state = json_set(COALESCE(NULLIF(state, ''), '{}'), '$.galaxy', json(?), '$.galaxy_user', COALESCE(?, json_extract(state, '$.galaxy_user'))) WHERE id = ?")
        .run(JSON.stringify({ ...(means ? { means } : {}), seen }), read.person ?? null, a.id));
    }
  }
  // what the PC has for a store that is not connected here (counted, not kept)
  const other = Object.fromEntries(STORES.filter((s) => !accounts.some((a) => a.platform === s)).map((s) => [s, found[s].length]));
  return { ok: true, accounts: out, not_connected: other };
}
