// The totals the helper on a PC sends, turned into reports for its accounts (providers/galaxy.js): from GOG Galaxy
// on Windows (public/helper/windows.ps1), or from Heroic and Lutris on Linux (public/helper/launchers.py).
// Play the Windows helper saw for itself is read in pcgames.js. The first copies a few columns of Galaxy's database; who played, which entries
// are extras and what each game is called is worked out here, by the same reading as a database chosen by hand
// (galaxy.js). Every source names a game by the store's own id, and the highest total of a game counts.
import { createHash } from 'node:crypto';
import { HttpError } from '../util.js';
import { galaxy } from './galaxy.js';
import { unmemoized } from './stats.js';
import { MAX_ROW_MINUTES } from './importer.js';
import { parseAccount } from './sync.js';
import { normalizeTitle } from './titles.js';

const MIN = 60_000;
/** The accounts a PC's helper feeds: a store's own, and every other PC game in one. */
export const HELPED = ['gog', 'epic', 'pcgames'];
const IN_HELPED = HELPED.map((p) => `'${p}'`).join(', ');
const STORES = ['gog', 'epic'];
const MOST_ROWS = 60_000;
// "the helper looks every ten minutes": a total that grew between two looks this close grew just now
const CLOSE_MS = 25 * MIN;

export const helperAccounts = (db) => db.prepare(`SELECT * FROM accounts WHERE platform IN (${IN_HELPED}) ORDER BY id`).all().map(parseAccount);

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

/** What the Linux helper read from Heroic and Lutris (public/helper/launchers.py), as rows like Galaxy's. */
function launcherRows(list) {
  if (list.length > MOST_ROWS) throw new HttpError(400, `games must be a list of at most ${MOST_ROWS} rows`);
  const rows = []; const had = new Set();
  const at = (v) => (typeof v === 'string' && Number.isFinite(Date.parse(v)) ? v : undefined);
  for (const g of list) {
    if (!g || typeof g !== 'object' || typeof g.key !== 'string' || g.key.length > 200 || !/^(?:gog|epic|pcgames)_./.test(g.key) || typeof g.title !== 'string' || !g.title.trim() || had.has(g.key)) continue;
    const minutes = Number(g.minutes ?? NaN);
    if (!(minutes >= 0 && minutes <= MAX_ROW_MINUTES)) continue;
    had.add(g.key);
    rows.push({ release: g.key, title: g.title.trim().slice(0, 300), platform: g.key.slice(0, g.key.indexOf('_')), playtime_minutes: Math.round(minutes), last_played: at(g.last), first_played: at(g.first) });
  }
  return { rows };
}

/**
 * Heroic also takes over the store's own total, play on other computers included, whenever a game's page is
 * opened there. Time that comes with no new play on this computer, or is more than it can have been played for
 * since its first start here, is from before or from elsewhere: history, never a burst today.
 */
function fromElsewhere(g, was, since) {
  const last = Date.parse(g.last_played ?? ''); const first = Date.parse(g.first_played ?? '');
  if (!(last > (was?.last_played_at ?? since ?? 0))) return true;
  return !was && !(g.playtime_minutes <= (last - first) / MIN + 5);
}

/** The Epic game the account already has under another launcher's id, by its name, when only one can be meant. */
function sameGames(db, accountId, games) {
  const here = new Set(games.map((g) => g.release)); const named = new Map();
  for (const e of db.prepare("SELECT ext_id, title FROM entries WHERE account_id = ? AND platform = 'epic'").all(accountId)) {
    if (!here.has(e.ext_id)) named.set(normalizeTitle(e.title), named.has(normalizeTitle(e.title)) ? null : e.ext_id);
  }
  const known = db.prepare('SELECT 1 FROM entries WHERE account_id = ? AND ext_id = ?');
  return games.map((g) => {
    const other = known.get(accountId, g.release) ? null : named.get(normalizeTitle(g.title));
    if (!other) return g;
    named.delete(normalizeTitle(g.title));
    return { ...g, release: other };
  });
}

/** Accounts that count a game themselves when it runs outside the big stores' own launchers. */
const COUNT_THEMSELVES = ['gamevault', 'drop', 'itch', 'romm', 'gog', 'epic'];
export const countedElsewhere = (db, title, platforms = COUNT_THEMSELVES) => !!db.prepare(`SELECT 1 FROM games g JOIN entries e ON e.game_id = g.id
  WHERE g.norm_title = ? AND e.excluded = 0 AND e.account_id IS NOT NULL AND e.platform IN (SELECT value FROM json_each(?)) LIMIT 1`).get(normalizeTitle(title), JSON.stringify(platforms));

/** The launcher's record on this PC has not changed: the next play began after this look. True when an account never got the record. */
export function galaxySame({ db, sync }, key, now = Date.now()) {
  let fresh = false;
  for (const a of helperAccounts(db)) {
    if (!STORES.includes(a.platform) || !a.enabled) continue;
    if (!a.state?.galaxy?.seen?.[key]) { fresh = true; continue; }
    sync.noNews(a.id, now);
    unmemoized(db, db.prepare("UPDATE accounts SET state = json_set(state, '$.galaxy.seen.' || ?, json(?)) WHERE id = ?").run(JSON.stringify(String(key)), JSON.stringify({ ...a.state.galaxy.seen[key], at: now }), a.id));
  }
  return fresh;
}

/** Validate the launcher side before a combined report can touch any games or presence. */
export function readPcLibrary(db, body) {
  const launchers = Array.isArray(body.games);
  const selected = typeof body.share === 'string' ? body.share.split(',') : null;
  const stores = (launchers ? HELPED : STORES).filter(s => !selected || selected.includes(s === 'pcgames' ? 'pcgames' : 'galaxy'));
  const connected = helperAccounts(db);
  const accounts = connected.filter((a) => stores.includes(a.platform));
  const known = accounts.map((a) => a.state?.galaxy_user).find(Boolean) || null;
  const read = launchers ? launcherRows(body.games) : galaxy(tables(body), known);
  if (known && read.person && read.person !== known) throw new HttpError(409, 'GOG Galaxy on this PC is signed in as somebody else than before. Nothing was changed. To track this person instead, disconnect GOG in Vestigo and connect it again.', { code: 'other_person' });
  return { launchers, stores, accounts, read };
}

/** One message from a PC. `key`: the helper's key that sent it, by its number (0: sent by hand with another token). */
export async function galaxyReport({ db, sync }, body, key = 0, library = readPcLibrary(db, body)) {
  const now = Date.now();
  const { launchers, stores, accounts, read } = library;
  const found = Object.fromEntries(stores.map((s) => [s, read.rows.filter((r) => r.platform === s && !(s === 'pcgames' && countedElsewhere(db, r.title)))]));
  const time = (v) => (v ? Date.parse(v) : null);
  const out = [];
  for (const a of accounts) {
    const games = sameGames(db, a.id, found[a.platform]);
    if (!a.enabled) { out.push({ platform: a.platform, games: games.length, paused: true }); continue; }
    const digest = createHash('sha256').update(JSON.stringify(games.map((g) => [g.release, g.title, g.playtime_minutes, g.last_played ?? null]).sort((x, y) => (x[0] < y[0] ? -1 : 1)))).digest('hex').slice(0, 24);
    const was = a.state?.galaxy || {};
    const last = was.seen?.[key]; // this PC's look before this one: { digest, at }
    let means = was.means || null;
    if (a.last_sync_at && last?.digest === digest) {
      sync.noNews(a.id, now);
      out.push({ platform: a.platform, games: games.length, new_minutes: 0 });
    } else {
      const before = new Map(db.prepare(`SELECT ext_id, last_played_at, last_synced_at, COALESCE((SELECT playtime_min FROM snapshots s WHERE s.entry_id = e.id ORDER BY s.id DESC LIMIT 1), 0) reading
        FROM entries e WHERE account_id = ?`).all(a.id).map((e) => [e.ext_id, e]));
      const items = games.map((g) => ({ extId: g.release, title: g.title, playtimeMin: g.playtime_minutes, lastPlayedAt: time(g.last_played), firstPlayedAt: time(g.first_played),
        // (what is new here was played since this PC's own last look, however often another one looked meanwhile)
        ...(last ? { windowFrom: last.at, sinceLook: last.at } : before.has(g.release) || !a.last_sync_at ? {} : { backfill: true }),
        ...(launchers && fromElsewhere(g, before.get(g.release), last?.at) ? { backfill: true } : {}) }));
      if (!launchers) means = readDates(items, before, now, means);
      const res = await sync.report(a.id, items);
      out.push({ platform: a.platform, games: games.length, new_minutes: res.minutes_added });
    }
    if (sync.account(a.id)) {
      const keys = new Set(db.prepare("SELECT id FROM api_tokens WHERE scope = 'helper'").all().map((t) => String(t.id)));
      const seen = Object.fromEntries(Object.entries({ ...was.seen, [key]: { digest, at: now } }).filter(([k]) => k === String(key) || keys.has(k)));
      unmemoized(db, db.prepare("UPDATE accounts SET state = json_set(COALESCE(NULLIF(state, ''), '{}'), '$.galaxy', json(?), '$.galaxy_user', COALESCE(?, json_extract(state, '$.galaxy_user'))) WHERE id = ?")
        .run(JSON.stringify({ ...(means ? { means } : {}), seen }), read.person ?? null, a.id));
    }
  }
  // what the PC has for a store that is not connected here (counted, not kept)
  const other = Object.fromEntries(stores.filter((s) => !accounts.some((a) => a.platform === s)).map((s) => [s, found[s].length]));
  return { ok: true, accounts: out, not_connected: other };
}
