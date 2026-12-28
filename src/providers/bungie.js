import { ProviderError, readText } from './http.js';

// What Destiny 2 and the first Destiny count about a player, from Bungie's own service (github.com/Bungie-net/api), with a key you
// make on bungie.net. No play comes from here: Destiny's hours are already counted by Steam, Xbox or
// PlayStation, where it was started. So this account has no games, and keeps its numbers in its state.
const HOST = 'www.bungie.net';
const API = `https://${HOST}/Platform`;
const FIRST = `https://${HOST}/d1/Platform`; // the first Destiny's, which still answers
const PAGE = 'https://www.bungie.net/en/Application';
const WAIT = 30_000;
/** The games whose pages show these numbers (services/gamestats.js), and where the account's state keeps each. */
export const DESTINY = [{ title: 'Destiny 2', steam: '1085660', key: 'stats' }, { title: 'Destiny', steam: '', key: 'first_stats' }];

const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const BAD_KEY = new Set([2101, 2102, 2125, 2126]);
const BUSY = new Set([31, 35, 36, 37, 51, 54, 55, 56, 57, 1672]);
const badKey = (status) => new ProviderError(`Bungie turned down the API key. Copy it again from ${PAGE}`, { status, auth: true, field: 'api_key' });

/** Bungie's answer to one call, or what its error code means. */
function unwrap(status, text) {
  let r; try { r = JSON.parse(text); } catch { /* a web page: its maintenance notice */ }
  if (!isObject(r) || !Number.isInteger(r.ErrorCode)) {
    if (isObject(r) && status === 401) throw badKey(status);
    throw new ProviderError('Bungie’s service is not answering right now. Your saved numbers are unchanged. Try again later.', { status: status >= 500 ? status : 503 });
  }
  const code = r.ErrorCode;
  if (code === 1) return r.Response;
  if (BAD_KEY.has(code)) throw badKey(status);
  if (code === 2107) throw new ProviderError(`This Bungie key only works from one web address. Open your app at ${PAGE}, empty its Origin Header and save it`, { status, auth: true, field: 'api_key' });
  if (BUSY.has(code) || status === 429) {
    const wait = Number(r.ThrottleSeconds);
    throw new ProviderError('Bungie asks for a pause between requests', { status: 429, rateLimited: true, retryAfter: wait > 0 ? wait : 60 });
  }
  if (code === 5) throw new ProviderError('Bungie has turned Destiny’s service off for maintenance. Your saved numbers are unchanged. Try again later.', { status: 503 });
  if (code === 1601) throw Object.assign(new ProviderError('Bungie has no Destiny 2 character under this name', { status: 404, field: 'username' }), { none: true });
  if (code === 1665) throw Object.assign(new ProviderError('Bungie says this player’s Destiny history is private. Allow it to be shown under Privacy in your settings on bungie.net, then try again', { status: 403 }), { none: true });
  const said = typeof r.Message === 'string' ? r.Message.replace(/\s+/g, ' ').trim().slice(0, 160) : '';
  throw new ProviderError(`Bungie could not answer${said ? `. It said: ${said}` : ` (${code})`}`, { status: status >= 400 ? status : 502 });
}

// ---------- the numbers ----------
const count = (r, key) => { const n = r?.[key]?.basic?.value; return typeof n === 'number' && Number.isFinite(n) && n > 0 && n < 1e15 ? n : 0; };
const WEAPONS = { AutoRifle: 'Auto rifle', BeamRifle: 'Beam rifle', Bow: 'Bow', Glaive: 'Glaive', FusionRifle: 'Fusion rifle', HandCannon: 'Hand cannon', TraceRifle: 'Trace rifle', MachineGun: 'Machine gun', Machinegun: 'Machine gun',
  PulseRifle: 'Pulse rifle', RocketLauncher: 'Rocket launcher', ScoutRifle: 'Scout rifle', Shotgun: 'Shotgun', Sniper: 'Sniper rifle', Submachinegun: 'Submachine gun', SideArm: 'Sidearm', Sword: 'Sword', GrenadeLauncher: 'Grenade launcher' };
/** The kind of weapon with the most kills. (Bungie's own weaponBestType names another one.) */
function weapon(...parts) {
  const [key, n] = Object.keys(WEAPONS).map((k) => [k, parts.reduce((sum, r) => sum + count(r, `weaponKills${k}`), 0)]).sort((a, b) => b[1] - a[1])[0];
  return n ? WEAPONS[key] : null;
}

const allTime = (reply, mode) => { const t = reply?.mergedAllCharacters?.results?.[mode]?.allTime; return isObject(t) ? t : {}; };
/** Seconds in activities, to tell which of a player's platforms is the one they play on. */
const seconds = (reply) => count(allTime(reply, 'allPvE'), 'secondsPlayed') + count(allTime(reply, 'allPvP'), 'secondsPlayed');

/** All of a player's characters together, deleted ones too: [{ label, value, format }], as services/gamestats.js keeps them. */
export function destinyStats(reply, power = 'Highest Power') {
  const pve = allTime(reply, 'allPvE'); const pvp = allTime(reply, 'allPvP');
  const n = (r, key, label) => ({ label, value: Math.round(count(r, key)), format: 'number' });
  const matches = count(pvp, 'activitiesEntered'); const won = count(pvp, 'activitiesWon');
  const ratio = count(pvp, 'deaths') ? Math.round((count(pvp, 'kills') / count(pvp, 'deaths')) * 100) / 100 : 0;
  return [
    n(pve, 'activitiesCleared', 'Activities finished'),
    n(pve, 'kills', 'Enemies defeated'),
    n(pvp, 'activitiesWon', 'PvP matches won'),
    n(pvp, 'kills', 'Guardians defeated'),
    { label: 'Most used weapon', value: weapon(pve, pvp), format: 'text' },
    { label: power, value: Math.max(count(pve, 'highestLightLevel'), count(pvp, 'highestLightLevel')), format: 'number' },
    n(pve, 'precisionKills', 'Precision kills'),
    n(pve, 'longestKillSpree', 'Most enemies in one life'),
    n(pve, 'publicEventsCompleted', 'Public events finished'),
    n(pve, 'heroicPublicEventsCompleted', 'Heroic public events'),
    n(pve, 'adventuresCompleted', 'Adventures finished'),
    n(pve, 'resurrectionsPerformed', 'Allies revived'),
    n(pve, 'orbsDropped', 'Orbs of Power made'),
    n(pve, 'deaths', 'Deaths'),
    { label: 'PvP matches played', value: matches, format: 'number' },
    { label: 'PvP matches won, share', value: matches >= won && won ? Math.round((won / matches) * 1000) / 10 : 0, format: 'percent' },
    { label: 'PvP kills per death', value: ratio, format: 'number' },
    n(pvp, 'bestSingleGameKills', 'Most kills in a PvP match'),
    n(pvp, 'longestKillSpree', 'Longest PvP kill streak'),
  ].filter((s) => s.value);
}

/** A Bungie name in its own spelling: "Name#0042". */
const NAME = /^([^#]{1,60})#(\d{1,4})$/;
const usable = (cards) => (Array.isArray(cards) ? cards : []).filter((c) => isObject(c) && Number.isInteger(c.membershipType) && c.membershipType > 0 && /^\d{1,20}$/.test(String(c.membershipId)));
/** The player's Destiny accounts. With cross save on, only the one the others now play as counts. */
function membersOf(cards) {
  const good = usable(cards);
  const active = good.filter((c) => !c.crossSaveOverride || c.crossSaveOverride === c.membershipType);
  return (active.length ? active : good).slice(0, 5);
}

export const bungie = {
  id: 'bungie',
  label: 'Destiny (Bungie)',
  group: 'stats',
  fields: [
    { key: 'username', label: 'Your Bungie name', type: 'text', required: true, placeholder: 'Guardian#1234', help: 'With the # and the numbers after it. It is on your profile at bungie.net, and in Destiny 2, beside your character’s name.' },
    { key: 'api_key', label: 'API key', type: 'password', required: true,
      steps: [
        `Open ${PAGE} and sign in.`,
        'Choose Create New App and give it a name. Under OAuth Client Type choose Not Applicable, and leave Origin Header empty.',
        'Accept Bungie’s terms if you agree with them, and create the app.',
        'Copy the API Key it shows and paste it here. Keep it to yourself.',
      ] },
  ],
  need: 'Your Bungie name and a free API key from bungie.net',
  minutes: 3,
  about: 'What Destiny 2 and the first Destiny counted about you: activities finished, enemies defeated, matches won. They show on each game’s page and on the Destiny series page.',
  notes: 'Both Destiny games’ own numbers about you. No games and no hours come from here: those come from Steam, Xbox or PlayStation. Vestigo is not affiliated with Bungie.',
  profile: { history: { update: 'on-exit', last_played: 'end', complete_library: false } },
  capabilities: {
    lifetime: null,
    recent: null,
    last_played: null,
    first_played: null,
    play_count: null,
    per_device: null,
    presence: null,
    history_anchors: null,
    achievements: null,
    rate_limit: 'Vestigo makes about 4 requests a sync, more if you play Destiny on several platforms',
    limitations: [
      'A game’s page shows the numbers once a connected account or you have added play of the game.',
      'Without cross save, the platform you played on the most is shown.',
      'Gambit is not in these numbers.',
      'The first Destiny’s numbers come from your PlayStation or Xbox, whichever you played it on the most.',
    ],
  },

  cleanConfig: (config) => {
    if (typeof config?.username !== 'string') return config;
    const name = config.username.normalize('NFC').replace(/＃/g, '#').replace(/\s*#\s*/g, '#').trim();
    const m = NAME.exec(name);
    return { ...config, username: m ? `${m[1]}#${m[2].padStart(4, '0')}` : name };
  },
  checkConfig: (config) => (NAME.test(config.username ?? '') ? null : { field: 'username', message: 'A Bungie name ends with # and numbers, like Guardian#1234' }),

  async ask(account, ctx, path, body = null, root = API) {
    const headers = { 'X-API-Key': String(account.config.api_key).trim(), Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) };
    const res = await ctx.http(`${root}${path}`, { headers, raw: true, ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}) }, { retries: 0, timeoutMs: WAIT });
    // (its errors say what is wrong in a code of their own, whatever the HTTP status)
    let timer;
    const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new ProviderError(`Request to ${HOST} timed out after ${WAIT / 1000}s`)), WAIT); });
    try { return unwrap(res.status, await Promise.race([readText(res, HOST), late])); } finally { clearTimeout(timer); }
  },

  async fetchLibrary(account, ctx) {
    if (!account.config.api_key) throw new ProviderError('A Bungie API key is required', { auth: true, field: 'api_key' });
    const [, displayName, code] = NAME.exec(account.config.username ?? '') || [];
    if (!displayName) throw new ProviderError('A Bungie name ends with # and numbers, like Guardian#1234', { field: 'username' });
    const cards = await this.ask(account, ctx, '/Destiny2/SearchDestinyPlayerByBungieName/-1/', { displayName, displayNameCode: Number(code) });
    if (!Array.isArray(cards)) throw new ProviderError('Bungie returned an incomplete answer. Your saved numbers are unchanged. Try again later.');
    const members = membersOf(cards);
    if (!members.length) throw new ProviderError(`Bungie knows no Destiny 2 player called ${account.config.username}. Check the name and the numbers after the #`, { field: 'username' });
    const kept = account.state || {};
    const first = await this.first(account, ctx, cards, members[0]);
    const now = await this.most(account, ctx, members, (m) => [`/Destiny2/${m.membershipType}/Account/${m.membershipId}/Stats/`]);
    if (!now.best && !first?.length) throw now.refused;
    const stats = now.best ? destinyStats(now.best.reply) : [];
    if (!stats.length && !first?.length) ctx.warn('Bungie has no Destiny play for this name yet');
    // (an empty answer after a full one is a service that forgot, not a player who did)
    const state = { ...kept, persona: displayName };
    if (stats.length) Object.assign(state, { stats, stats_at: Date.now() });
    if (first?.length) Object.assign(state, { first_stats: first, first_stats_at: Date.now() });
    return { items: [], state, complete: false, info: { stats: stats.length + (first?.length || 0) } };
  },

  /** The history with the most play among these accounts: { best: { reply } | null, refused: why the last had none }. */
  async most(account, ctx, members, call) {
    let best = null; let refused = null;
    for (const m of members) {
      let reply;
      try { reply = await this.ask(account, ctx, ...call(m)); } catch (err) {
        if (!err.none) throw err; // (any other failure says nothing about which platform is the main one)
        refused ??= err; continue;
      }
      if (!isObject(reply?.mergedAllCharacters)) throw new ProviderError('Bungie returned an incomplete answer. Your saved numbers are unchanged. Try again later.');
      if (!best || seconds(reply) > seconds(best.reply)) best = { reply };
    }
    return { best, refused };
  },

  /**
   * The first Destiny's numbers, or null when they could not be read now. It was only on Xbox and PlayStation,
   * each with its own characters: cross save, which came later, moved none of them. So the accounts it left
   * behind are looked up too. Whatever goes wrong here, Destiny 2 is still read.
   */
  async first(account, ctx, cards, main) {
    try {
      let all = cards;
      if (main.crossSaveOverride) {
        const linked = await this.ask(account, ctx, `/Destiny2/${main.membershipType}/Profile/${main.membershipId}/LinkedProfiles/?getAllMemberships=true`);
        all = [...cards, ...(Array.isArray(linked?.profiles) ? linked.profiles : []), ...(Array.isArray(linked?.profilesWithErrors) ? linked.profilesWithErrors.map((p) => p?.infoCard) : [])];
      }
      const consoles = new Map(usable(all).filter((c) => c.membershipType <= 2).map((c) => [String(c.membershipId), c]));
      const { best } = await this.most(account, ctx, [...consoles.values()].slice(0, 4), (m) => [`/Destiny/Stats/Account/${m.membershipType}/${m.membershipId}/`, null, FIRST]);
      return best ? destinyStats(best.reply, 'Highest Light') : [];
    } catch (err) {
      if (!(err instanceof ProviderError) || err.rateLimited || err.auth) throw err;
      return null;
    }
  },
};
