// What a game itself counted about you: matches won in Halo, headshots in Counter-Strike. Xbox calls them a
// game's "hero" stats and shows them on its page; Steam keeps them beside the achievements. They are read with
// the key you connected the account with, when a page that shows them is opened, and again only after you
// played. Destiny's come with the syncs of a Bungie account (providers/bungie.js), and Overwatch's from Blizzard's file
// (services/overwatch.js). Vestigo adds nothing of its
// own to them and counts no hours from them.
import { ProviderError, httpJson, noAnswer, spacer } from '../providers/http.js';
import { unwrap, envelopeCode } from '../providers/xbox.js';
import { providers } from '../providers/index.js';
import { DESTINY } from '../providers/bungie.js';
import { overwatchKept } from './overwatch.js';
import { normalizeTitle } from './titles.js';
import { TtlCache, cached } from './achievements.js';
import { parseAccount } from './sync.js';
import { unmemoized } from './stats.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const SETTLE = 15 * 60_000; // a game sends its counts a little after you stop
const MOST = 60; // of one game: a shooter counts every gun
const XBL = 'https://xbl.io/api/v2';
const STEAM = 'https://api.steampowered.com/ISteamUserStats';
/** The platforms that tell. */
export const STATS_FROM = ['xbox', 'steam'];

const clean = (v) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, 80) : '');
const num = (v) => { const n = typeof v === 'string' && v.trim() === '' ? NaN : Number(v); return Number.isFinite(n) && Math.abs(n) < 1e15 ? n : null; };
const tidy = (n) => (Number.isInteger(n) ? n : Math.round(n * 100) / 100);
/** One stat for each name (a game may count the same thing under several ids): the largest. Nothing that is still 0. */
function each(list) {
  const out = new Map();
  for (const s of list) {
    if (!s.label || s.value == null || s.value === 0 || s.value === '') continue;
    const key = s.label.toLowerCase(); const had = out.get(key);
    if (!had) out.set(key, s); else if (typeof s.value === 'number' && typeof had.value === 'number' && s.value > had.value) out.set(key, { ...s });
  }
  return [...out.values()].slice(0, MOST);
}

// Compare platform IDs as strings. Two different Steam IDs can be the same Number.
const conflicts = (expected, ...ids) => expected != null && ids.some((id) => id != null && String(id) !== String(expected));

// ---------- Xbox ----------
const UNIT = { milliseconds: 1 / 60_000, seconds: 1 / 60, minutes: 1, hours: 60 };
/**
 * A title's hero stats, in its own order: [{ label, value, format: number|percent|minutes|text }]. `xuid` and
 * `titleId`: another player's or another title's are not taken. A stat the player has not recorded has no value.
 */
export function xboxStats(reply, titleId, xuid = null) {
  return readXboxStats(reply, titleId, xuid) ?? [];
}

// A reply for someone else needs a retry. A valid empty answer can wait until the next play.
function readXboxStats(reply, titleId, xuid) {
  let mismatch = false;
  const wrong = (part) => {
    const grouped = String(part?.arrangebyfield ?? '').toLowerCase() === 'xuid';
    if (!conflicts(titleId, part?.titleid, part?.titleId, part?.TitleId) &&
        !conflicts(xuid, part?.xuid, part?.Xuid, part?.XUID, grouped ? part.arrangebyfieldid ?? '' : null)) return false;
    mismatch = true;
    return true;
  };
  const inner = unwrap(reply);
  if (wrong(reply) || (inner !== reply && wrong(inner))) return null;
  const groups = inner?.groups;
  const found = [];
  for (const g of Array.isArray(groups) ? groups : []) {
    if (!/^hero$/i.test(g?.name || '') || wrong(g)) continue;
    for (const c of Array.isArray(g.statlistscollection) ? g.statlistscollection : []) {
      if (wrong(c)) continue;
      for (const s of Array.isArray(c?.stats) ? c.stats : []) {
        if (!s || wrong(s)) continue;
        const how = s.groupproperties || {};
        const label = clean(how.DisplayName || s.properties?.DisplayName);
        if (!label || /^minutesplayed$/i.test(s.name || '')) continue; // (the hours are Vestigo's own)
        found.push({ at: Number(how.Ordinal ?? how.ordinal) || 0, ...xboxValue(s, String(how.DisplayFormat || ''), how.DisplayUnit), label });
      }
    }
  }
  if (mismatch && !found.length) return null;
  return each(found.sort((a, b) => a.at - b.at).map(({ label, value, format }) => ({ label, value, format })));
}
function xboxValue(s, shown, unit) {
  const n = num(s.value);
  if (n == null) return { value: clean(s.value) || null, format: 'text' };
  if (/timespan/i.test(shown)) return { value: Math.round(n * (UNIT[String(unit).toLowerCase()] ?? 1 / 60)), format: 'minutes' };
  // a whole percent, or a fraction of one when the stat is a Double
  if (/percent/i.test(shown)) return { value: tidy(/double/i.test(s.type || '') && Math.abs(n) <= 1 ? n * 100 : n), format: 'percent' };
  return { value: /integer/i.test(shown) ? Math.round(n) : tidy(n), format: 'number' };
}

// ---------- Steam ----------
// The names Valve's own shooters use, where Steam gives none (Counter-Strike 2) or only the raw ids (Team Fortress 2)
const CS = [['total_kills', 'Kills'], ['total_deaths', 'Deaths'], ['total_kills_headshot', 'Headshots'], ['total_wins', 'Rounds won'], ['total_rounds_played', 'Rounds played'],
  ['total_matches_won', 'Matches won'], ['total_matches_played', 'Matches played'], ['total_mvps', 'MVP stars'], ['total_planted_bombs', 'Bombs planted'], ['total_defused_bombs', 'Bombs defused'],
  ['total_kills_knife', 'Knife kills'], ['total_kills_ak47', 'AK-47 kills'], ['total_kills_m4a1', 'M4 kills'], ['total_kills_awp', 'AWP kills'], ['total_kills_deagle', 'Desert Eagle kills']];
const ratio = (a, b, label) => (a > 0 && b > 0 ? [{ label, value: tidy(a / b), format: 'number' }] : []);
const share = (a, b, label) => (a > 0 && b >= a ? [{ label, value: tidy(Math.round((a / b) * 1000) / 10), format: 'percent' }] : []);
const OWN = {
  730: (v) => [...CS.slice(0, 2).map(([k, label]) => ({ label, value: v.get(k) ?? null, format: 'number' })), ...ratio(v.get('total_kills'), v.get('total_deaths'), 'Kills per death'),
    ...share(v.get('total_shots_hit'), v.get('total_shots_fired'), 'Shots that hit'), ...CS.slice(2).map(([k, label]) => ({ label, value: v.get(k) ?? null, format: 'number' }))],
  440: (v) => {
    const classes = ['Scout', 'Soldier', 'Pyro', 'Demoman', 'Heavy', 'Engineer', 'Medic', 'Sniper', 'Spy'];
    const all = (k) => classes.reduce((n, c) => n + (v.get(`${c}.accum.${k}`) || 0), 0);
    const most = classes.map((c) => [c, v.get(`${c}.accum.iPlayTime`) || 0]).sort((a, b) => b[1] - a[1])[0];
    return [{ label: 'Kills', value: all('iNumberOfKills'), format: 'number' }, { label: 'Deaths', value: all('iNumDeaths'), format: 'number' }, { label: 'Kill assists', value: all('iKillAssists'), format: 'number' },
      { label: 'Points captured', value: all('iPointCaptures'), format: 'number' }, { label: 'Dominations', value: all('iDominations'), format: 'number' }, { label: 'Most played class', value: most[1] ? most[0] : null, format: 'text' }];
  },
};
/** A name written for a person ("Zombies Killed"), not an id ("Scout.accum.iPlayTime", "STAT_12"). */
const forPeople = (label, id) => !!label && label !== id && !/[_.{}#]|[a-z]\d{2,}$/.test(label) && (/\s/.test(label) || /^[A-Z][a-z]+$/.test(label));
// a time or a distance means nothing without its unit, and Steam does not say which it is
const noUnit = (label) => /\b(time|duration|distance|travell?ed|playtime)\b/i.test(label) && !/\b(times|km|miles?|met(er|re)s?|feet|hours?|minutes?|seconds?|days?|m|ft)\b/i.test(label);
/** A game's own counts from GetUserStatsForGame and the names in GetSchemaForGame. */
export function steamStats(reply, schema, appid) {
  const mine = reply?.playerstats?.stats;
  // (older games answer { NAME: { value } })
  const list = Array.isArray(mine) ? mine : mine && typeof mine === 'object' ? Object.entries(mine).map(([name, x]) => ({ name, value: x?.value ?? x })) : [];
  const values = new Map(list.filter((s) => s?.name != null && num(s.value) != null).map((s) => [String(s.name), num(s.value)]));
  if (Object.hasOwn(OWN, String(appid))) return each(OWN[appid](values));
  return each((Array.isArray(schema) ? schema : []).flatMap((d) => {
    const label = clean(d?.displayName);
    return values.has(String(d?.name)) && forPeople(label, String(d.name)) && !noUnit(label) ? [{ label, value: tidy(values.get(String(d.name))), format: 'number' }] : [];
  }));
}

// ---------- reading and keeping ----------
const COPIES = `SELECT e.id entry_id, e.game_id, e.platform, e.ext_id, e.account_id, e.title, e.playtime_min, e.last_played_at, e.meta, a.name account_name, a.enabled, s.stats, s.read_at, s.tried_at
  FROM entries e JOIN accounts a ON a.id = e.account_id LEFT JOIN game_stats s ON s.account_id = e.account_id AND s.ext_id = e.ext_id
  WHERE e.game_id IN (SELECT value FROM json_each(?)) AND e.excluded = 0 AND e.platform IN ('xbox', 'steam') ORDER BY e.playtime_min DESC, e.id`;
// Destiny, whichever platform it was played on: its numbers are the player's, kept by the Bungie account's own sync
const DESTINY_GAMES = `SELECT g.id, g.title FROM games g WHERE g.id IN (SELECT value FROM json_each(?))
  AND (g.norm_title = ? OR EXISTS (SELECT 1 FROM entries e WHERE e.game_id = g.id AND e.platform = 'steam' AND e.ext_id = ?))
  AND EXISTS (SELECT 1 FROM entries e WHERE e.game_id = g.id AND e.excluded = 0 AND (e.playtime_min > 0 OR e.last_played_at IS NOT NULL))`;
const parse = (s, or) => { try { return JSON.parse(s) ?? or; } catch { return or; } };

/** Whether a copy's counts are due: never read, or played since. A failed try waits an hour. */
export function due(c, now = Date.now()) {
  if (!c.enabled || !(c.playtime_min > 0 || c.last_played_at)) return false;
  if (c.platform === 'steam' && (!/^\d+$/.test(c.ext_id) || parse(c.meta, {}).has_stats === false)) return false;
  if (c.tried_at != null && c.tried_at <= now && now - c.tried_at < HOUR) return false;
  return c.read_at == null || c.read_at > now || (c.last_played_at ?? 0) + SETTLE > c.read_at;
}

export class GameStats {
  constructor({ db, sync, log }) {
    Object.assign(this, { db, sync, log });
    this.running = new Map(); // "account:title" -> its read, so two pages do not ask twice
    this.gap = spacer(250);
    this.online = new TtlCache(500);
  }

  copies(ids) { return this.db.prepare(COPIES).all(JSON.stringify(ids)); }

  /** What is kept for these games: { games: [{ game_id, copies: [...] }] in the order asked, waiting }. */
  of(ids) {
    const byGame = new Map(ids.map((id) => [id, []]));
    let waiting = 0;
    for (const c of this.copies(ids)) {
      if (due(c)) waiting++;
      const stats = parse(c.stats, []);
      if (stats.length) byGame.get(c.game_id).push({ entry_id: c.entry_id, platform: c.platform, account_name: c.account_name, title: c.title, read_at: c.read_at, stats });
    }
    for (const { game_id, ...copy } of [...this.destiny(ids), ...overwatchKept(this.db, ids)]) byGame.get(game_id).unshift(copy);
    return { games: [...byGame].filter(([, copies]) => copies.length).map(([game_id, copies]) => ({ game_id, copies })), waiting };
  }

  /** What Bungie accounts keep, for those of these games that are a Destiny. */
  destiny(ids) {
    const accounts = this.db.prepare("SELECT name, state FROM accounts WHERE platform = 'bungie' ORDER BY id DESC").all().map((a) => ({ name: a.name, state: parse(a.state, {}) }));
    return DESTINY.flatMap(({ title, steam, key }) => {
      const kept = accounts.filter((a) => Array.isArray(a.state[key]) && a.state[key].length);
      if (!kept.length) return [];
      return this.db.prepare(DESTINY_GAMES).all(JSON.stringify(ids), normalizeTitle(title), steam)
        .flatMap((g) => kept.map((a) => ({ game_id: g.id, entry_id: null, platform: 'bungie', account_name: a.name, title: g.title, read_at: a.state[`${key}_at`], stats: a.state[key] })));
    });
  }

  /** Read up to `max` of the copies that are due, the most played first. Returns how many answered. */
  async read(ids, max = 3) {
    let answered = 0;
    const off = new Set(); // accounts that can't be asked now
    // Capture each account and library before the first wait. A restore or reconnect
    // can reuse all the same IDs while the previous page is still reading.
    const queue = this.copies(ids).filter((x) => due(x)).slice(0, max)
      .map((c) => ({ c, live: this.sync.lease(c.account_id) }));
    for (const { c, live } of queue) {
      if (off.has(c.account_id) || !live()) continue;
      const key = `${c.account_id}:${c.ext_id}`;
      let job = this.running.get(key);
      if (!job?.live()) {
        const result = this.one(c).finally(() => {
          if (this.running.get(key)?.result === result) this.running.delete(key);
        });
        job = { live, result };
        this.running.set(key, job);
      }
      const r = await job.result;
      if (r === 'later') off.add(c.account_id); else if (r === 'read') answered++;
    }
    return answered;
  }

  /** (No other answer of Vestigo's is made of these: they leave the rest of its memory alone.) */
  keep(sql, ...values) { return unmemoized(this.db, this.db.prepare(sql)).run(...values); }

  /** How many people play these games on Steam now: { game id: number }. Asked without a key, and kept ten minutes. A paused account's games are not asked about. */
  async playing(ids, max = 6) {
    const out = {};
    const pages = this.copies(ids).filter((c) => c.enabled && c.platform === 'steam' && /^\d+$/.test(c.ext_id)).slice(0, max);
    await Promise.all(pages.map(async (c) => {
      let n = this.online.get(c.ext_id)?.value;
      if (n === undefined) {
        try {
          const r = await httpJson(`${STEAM}/GetNumberOfCurrentPlayers/v1/?appid=${c.ext_id}`, {}, { retries: 0, timeoutMs: 8000 });
          n = num(r?.response?.player_count);
        } catch { n = null; }
        this.online.set(c.ext_id, n, 10 * 60_000);
      }
      if (n > 0) out[c.game_id] = Math.max(out[c.game_id] || 0, n);
    }));
    return out;
  }

  // A page may have queued this copy before a pause, unlink, move or exclusion.
  active(c, ctx) {
    return !ctx.stopped() && !!this.db.prepare(`SELECT 1 FROM entries e JOIN accounts a ON a.id = e.account_id
      WHERE e.id = ? AND e.account_id = ? AND e.game_id = ? AND e.ext_id = ? AND e.platform = ?
        AND e.excluded = 0 AND a.enabled = 1`).get(c.entry_id, c.account_id, c.game_id, c.ext_id, c.platform);
  }

  /** One copy: 'read' (answered, even with nothing), 'failed' (tried again in an hour) or 'later' (this account can't be asked now). */
  async one(c) {
    const account = parseAccount(this.db.prepare('SELECT * FROM accounts WHERE id = ?').get(c.account_id));
    if (!account?.enabled || this.sync.blockedUntil(account.id) > Date.now()) return 'later';
    const ctx = this.sync.ctxFor(account);
    await this.gap();
    if (!this.active(c, ctx) || this.sync.blockedUntil(account.id) > Date.now()) return 'later';
    // the hour's requests are for hours first: these take none of the last half
    if (c.platform === 'xbox') { const limit = providers.xbox.hourlyLimit(account); if (ctx.remainingBudget(limit) <= Math.ceil(limit / 2)) return 'later'; }
    const at = Date.now();
    let stats = null; let away = null;
    try {
      stats = c.platform === 'xbox' ? await this.xbox(account, c, ctx) : await this.steam(account, c, ctx);
    } catch (err) {
      if (!(err instanceof ProviderError)) this.log.warn(`Game stats of ${c.title}: ${err.message}`);
      if (err.auth || err.badKey || err.rateLimited || err.blocked) return 'later';
      // refused for this title: it keeps none, which is an answer
      if (!noAnswer(err) && err.status >= 400 && err.status < 500) stats = []; else away = err;
    }
    if (!this.active(c, ctx)) return 'later';
    if (away || !stats) {
      this.keep('INSERT INTO game_stats(account_id, ext_id, tried_at) VALUES (?, ?, ?) ON CONFLICT(account_id, ext_id) DO UPDATE SET tried_at = excluded.tried_at', c.account_id, c.ext_id, at);
      return 'failed';
    }
    // (an empty answer after a full one is a service that forgot, not a game that did)
    this.keep(`INSERT INTO game_stats(account_id, ext_id, stats, read_at, tried_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(account_id, ext_id) DO UPDATE SET stats = CASE WHEN excluded.stats = '[]' THEN game_stats.stats ELSE excluded.stats END, read_at = excluded.read_at, tried_at = excluded.tried_at`,
    c.account_id, c.ext_id, JSON.stringify(stats), at, at);
    return 'read';
  }

  async xbox(account, c, ctx) {
    const r = await ctx.http(`${XBL}/achievements/stats/${encodeURIComponent(c.ext_id)}`, { headers: providers.xbox.headers(account) }, { retries: 0, bodyStatus: envelopeCode });
    const inner = unwrap(r);
    if (!inner || typeof inner !== 'object' || !(Array.isArray(inner.groups) || Array.isArray(inner.statlistscollection))) return null;
    return readXboxStats(r, c.ext_id, account.state?.xuid ?? account.state?.verify_xuid ?? null);
  }

  async steam(account, c, ctx) {
    const steamid = account.state?.steamid64;
    if (!steamid) return null;
    const key = encodeURIComponent(account.config.api_key);
    const r = await ctx.http(`${STEAM}/GetUserStatsForGame/v2/?key=${key}&steamid=${steamid}&appid=${c.ext_id}`, {}, { retries: 0 });
    const player = r?.playerstats;
    if (!player || conflicts(steamid, player.steamID, player.steamid, player.steamId) ||
        conflicts(c.ext_id, player.appid, player.appId, player.appID) || !this.active(c, ctx)) return null;
    if (!r.playerstats.stats) return [];
    const schema = Object.hasOwn(OWN, c.ext_id) ? [] : await cached(ctx.cache, `steam:stat-names:${c.ext_id}`, DAY, async () => {
      const s = await ctx.http(`${STEAM}/GetSchemaForGame/v2/?key=${key}&appid=${c.ext_id}&l=english`, {}, { retries: 0 });
      return (s?.game?.availableGameStats?.stats || []).map((x) => ({ name: x.name, displayName: x.displayName }));
    });
    return schema ? steamStats(r, schema, c.ext_id) : null; // (no names now: another time)
  }
}
