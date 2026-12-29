import { ProviderError } from './http.js';
import { baseUrl, addressProblem } from './address.js';
import { exactSession, sittings, SITTING_GAP } from '../services/sync/exact.js';
import { normalizeTitle } from '../services/titles.js';
import { text } from '../services/achievements.js';

// Home Assistant (home-assistant.io), read through the history it keeps of its sensors. You name the
// sensors: one whose state is the game being played, or one that is on while one game runs. Only those
// are asked for. (Sending play to Home Assistant is src/reporting/homeassistant.js.)
const MIN = 60_000;
const DAY = 86_400_000;
const BACK = 366 * DAY; // how far back a sensor is read the first time (it keeps 10 days unless told otherwise)
const STEP = 30 * DAY;
const SETTLED = 10 * MIN; // a sitting is over once nothing was added to it for this long
const LAG = MIN; // (its history is written a moment after it happens)
const STUCK = DAY; // (a sensor that says one game for longer has stopped looking)
const ENTITY = /^[a-z0-9_]+\.[a-z0-9_]+$/;
/** What a sensor says when no game is on. */
const NOTHING = new Set(['', 'unknown', 'unavailable', 'none', 'null', 'off', 'false', 'idle', 'standby', 'offline', 'online', 'away', 'busy', 'snooze', 'on', 'true', 'home', 'not_home', 'not playing', 'nothing', 'no game', 'no title', 'menu', '-']);
const RUNNING = new Set(['on', 'true', 'running', 'playing', 'active', 'open']);

/** "sensor.now_playing" and "binary_sensor.hades = Hades" lines as [{ entity, title }]; title is null when the sensor says it. */
export function sensorsOf(value) {
  const seen = new Set(); const out = [];
  for (const line of String(value ?? '').split(/[\n;]+/)) {
    const [, entity = '', title = ''] = /^\s*([^=\s]+)\s*(?:=\s*(.{1,300}?))?\s*$/.exec(line) || [];
    const id = entity.toLowerCase();
    if (!ENTITY.test(id) || seen.has(id) || (line.includes('=') && !normalizeTitle(title))) continue;
    seen.add(id); out.push({ entity: id, title: title || null });
  }
  return out;
}
const lines = (value) => String(value ?? '').split(/[\n;]+/).filter((l) => l.trim()).length;
const time = (v) => { const t = Date.parse(String(v ?? '')); return Number.isFinite(t) ? t : null; };

/** One sensor's states, in order, as spells of play: [{ start, end, title }]. */
export function spellsOf(states, { title }, upto) {
  const out = [];
  const list = states.map((s) => ({ at: time(s?.last_changed ?? s?.last_updated), state: String(s?.state ?? '').trim() })).filter((s) => s.at != null).sort((a, b) => a.at - b.at);
  for (const [i, s] of list.entries()) {
    const low = s.state.toLowerCase();
    const game = title ? (RUNNING.has(low) ? title : null) : NOTHING.has(low) || !normalizeTitle(s.state) ? null : s.state;
    const end = Math.min(upto, list[i + 1]?.at ?? upto);
    if (!game || end <= s.at) continue;
    const last = out[out.length - 1];
    if (last && last.end === s.at && last.title === game) last.end = end; else out.push({ start: s.at, end, title: game });
  }
  return out;
}

export const homeassistant = {
  id: 'homeassistant',
  label: 'Home Assistant',
  group: 'server',
  exact: true, // every session comes with its own start and end
  fields: [
    { key: 'url', label: 'Home Assistant address', type: 'text', required: true, placeholder: 'http://192.168.1.40:8123' },
    { key: 'token', label: 'Long-lived access token', type: 'password', required: true, help: 'In Home Assistant, open your profile, then Security, and create one under Long-lived access tokens.' },
    { key: 'sensors', label: 'Sensors to read', type: 'textarea', required: true, placeholder: 'sensor.pc_now_playing\nbinary_sensor.hades_running = Hades', help: 'One on each line. A sensor that says which game is on goes alone. For one that is on while a game runs, add an equals sign and the game.' },
  ],
  need: 'Home Assistant with a sensor that knows what is being played',
  minutes: 5,
  about: 'Any game a Home Assistant sensor sees, from any store: every session with its real start and end.',
  notes: 'Only the sensors you name are read. Every state of a sensor listed alone is taken for a game, so do not list one that shows any window or program. Games another of your accounts already reads are left out.',
  profile: {
    history: {
      update: 'on-exit',
      last_played: 'end',
      complete_library: false,
    },
  },
  capabilities: {
    lifetime: 'the sum of your play sessions',
    recent: null,
    last_played: 'the end of the latest session',
    first_played: 'the start of the first session',
    play_count: null,
    per_device: null,
    presence: null,
    history_anchors: null,
    achievements: null,
    rate_limit: 'none (your own server)',
    limitations: [
      'Home Assistant keeps 10 days of history unless you set it to keep more. Play older than that is not there to read.',
      'A sensor that says one game for over a day without a break is taken to be stuck, and that spell is left out.',
      'Games that Steam, Xbox, PlayStation, Nintendo, RetroAchievements, RomM, GameVault, Drop or Gaseous reads here are left to that account.',
    ],
  },

  checkConfig: (config) => {
    const url = addressProblem(config.url);
    if (url) return { field: 'url', message: url };
    const list = sensorsOf(config.sensors);
    if (!list.length) return { field: 'sensors', message: 'Name at least one sensor, such as sensor.pc_now_playing' };
    if (list.length < lines(config.sensors)) return { field: 'sensors', message: 'Each line needs a sensor such as sensor.pc_now_playing, and each sensor only once' };
    const own = list.find((s) => /\.(?:.*_)?vestigo(?:_|$)/.test(s.entity));
    if (own) return { field: 'sensors', message: `${own.entity} is filled in by Vestigo, so it would count your play twice` };
    const player = list.find((s) => !s.title && !/^(?:sensor|input_text|text|input_select|select)\./.test(s.entity));
    return player ? { field: 'sensors', message: `${player.entity} does not say which game is on. Use a sensor that does, or add an equals sign and the game` } : null;
  },

  async fetchLibrary(account, ctx) {
    const cfg = account.config;
    const sensors = sensorsOf(cfg.sensors);
    if (!cfg.url || !cfg.token || !sensors.length) throw new ProviderError('A Home Assistant address, a token and at least one sensor are required', { auth: true });
    const base = baseUrl(cfg.url);
    const ask = async (path) => {
      try {
        return await ctx.http(`${base}/api${path}`, { redirect: 'manual', headers: { Accept: 'application/json', Authorization: `Bearer ${String(cfg.token).trim().replace(/^Bearer\s+/i, '')}` } }, { timeoutMs: 30_000, leftMs: ctx.leftMs });
      } catch (err) {
        if (err.status === 401 || err.status === 403) throw new ProviderError('Home Assistant turned down the token. Create a new one there.', { status: err.status, auth: true, field: 'token' });
        if ((err.status >= 300 && err.status < 400) || /invalid JSON/.test(err.message)) throw new ProviderError(`${base} answered, but not as Home Assistant does. Check the address.`, { status: err.status, field: 'url' });
        throw err;
      }
    };
    const unknown = () => new ProviderError('Home Assistant gave an answer Vestigo does not know. Your saved games are unchanged.');
    let hello;
    try { hello = await ask('/'); } catch (err) {
      if (err.status === 404) throw new ProviderError(`${base} answered, but not as Home Assistant does. Check the address.`, { status: 404, field: 'url' });
      throw err;
    }
    if (typeof hello?.message !== 'string') throw new ProviderError(`${base} answered, but not as Home Assistant does. Check the address.`, { field: 'url' });

    const missing = [];
    for (const s of sensors) {
      try { await ask(`/states/${s.entity}`); } catch (err) {
        if (err.status !== 404) throw err;
        missing.push(s.entity);
      }
    }
    // (a sensor can be gone for a while, when its integration did not start: its past is still read)
    if (missing.length && (!account.id || missing.length === sensors.length)) throw new ProviderError(`Home Assistant has no sensor called ${missing[0]}`, { status: 404, field: 'sensors' });

    const upto = Date.now() - LAG;
    const read = {}; // { sensor: how far it was read }, for the sensors still named
    const awaiting = [], gaps = [];
    const spells = [];
    for (const s of sensors) {
      const previous = account.state?.read?.[s.entity];
      const from = Math.max(previous || 0, upto - BACK);
      const history = async (a, upto) => {
        const r = await ask(`/history/period/${new Date(a).toISOString()}?${new URLSearchParams({ filter_entity_id: s.entity, end_time: new Date(Math.min(a + STEP, upto)).toISOString(), significant_changes_only: '0' })}&minimal_response&no_attributes`);
        // (a change without a time it can be placed at would be passed over, and the play it began lost
        // for good: this part is read again next time instead)
        const placed = (y) => { const t = time(y?.last_changed ?? y?.last_updated); return t != null && t <= Date.now() + DAY; };
        if (!Array.isArray(r) || r.some((x) => !Array.isArray(x) || x.some((y) => typeof y?.state !== 'string' || !placed(y)))) throw unknown();
        // (each part begins with the state at its start, which the part before it has too)
        // Minimal responses may omit the id after the first change, but must never name another sensor.
        if (r.length > 1 || r.some((x) => x.some((y) => y.entity_id != null && y.entity_id !== s.entity))) throw unknown();
        return r[0] || [];
      };
      // A recorder with no history on the first read may simply be starting up.
      // Probe just the latest interval until it answers, then recover the original history once.
      const waiting = account.state?.awaiting_history?.includes(s.entity);
      let start = from;
      if (waiting) {
        if (from >= upto || !(await history(Math.max(from, upto - STEP), upto)).length) {
          awaiting.push(s.entity);
          read[s.entity] = Math.max(from, upto);
          continue;
        }
        start = upto - BACK;
      }
      const states = [];
      let gap = false;
      for (let a = start; a < upto; a += STEP) {
        const page = await history(a, upto);
        // Each part after the first known state should include the sensor at the boundary.
        // Never infer an end across a hole or move the cursor beyond a missing page.
        if (!page.length && states.length) { gap = true; break; }
        states.push(...page);
      }
      if (gap) {
        gaps.push(s.entity);
        read[s.entity] = start;
        continue;
      }
      if (!states.length && (!previous || waiting)) awaiting.push(s.entity);
      read[s.entity] = states.length || !previous ? upto : from;
      for (const p of spellsOf(states, s, upto)) {
        if (p.end - p.start <= STUCK) spells.push({ ...p, entity: s.entity });
        // (still stuck: read from its start next time too, or the rest of it would look like a new, shorter one)
        else if (p.end === upto) read[s.entity] = p.start;
      }
    }

    const games = new Map();
    for (const p of spells) {
      const k = normalizeTitle(p.title);
      if (!games.has(k)) games.set(k, { title: p.title, spells: [] });
      games.get(k).spells.push(p);
    }
    const pending = ctx.pendingSensorPlays?.() || [];
    const items = []; let left = 0;
    for (const [extId, g] of games) {
      const list = sittings(g.spells, SITTING_GAP, { keepSpells: true });
      // (one that may still be going on waits, whole, for a later sync)
      const open = list.length && list[list.length - 1].end > upto - SETTLED ? list.pop() : null;
      if (open) for (const p of open.spells) read[p.entity] = Math.min(read[p.entity], p.start);
      if (ctx.elsewhere?.(g.title)) { left++; continue; }
      const existing = ctx.getEntry(extId);
      const sessions = [];
      for (const sitting of list) {
        // A platform may have just one observation, at the very start.
        if (pending.some(p => p.key === extId && p.start < sitting.end && (p.end > sitting.start || p.start === sitting.start))) {
          // Re-read just the sensors that contributed. On the next pass
          // the platform can own it, a saved timer can match it, or we
          // can still import it after a discarded timer or missing game.
          for (const p of sitting.spells) read[p.entity] = Math.min(read[p.entity], p.start);
          continue;
        }
        const session = exactSession({ key: sitting.start, ...sitting });
        if (!session) continue;
        // Near-simultaneous sensors can disagree at both edges. A linked tracker
        // must cover at least the longest whole reading. Keep the union intact
        // when no tracker matches, and never shorten separate or paused plays.
        const parts = sitting.spells;
        if (parts.length > 1 && parts.some(p => p.entity !== parts[0].entity)
          && parts.every(p => p.end > parts.at(-1).start && p.start - sitting.start < SITTING_GAP && sitting.end - p.end < SITTING_GAP)) {
          session.sensorSpan = parts.reduce((n, p) => Math.max(n, p.end - p.start), 0);
        }
        sessions.push(session);
      }
      if (!sessions.length) continue;
      items.push({
        extId, title: text(g.title, 300), iconUrl: null, coverUrl: null, sessions,
        playtimeMin: (existing?.playtime_min || 0) + sessions.reduce((n, s) => n + s.minutes, 0),
        lastPlayedAt: Math.max(existing?.last_played_at || 0, ...sessions.map((s) => s.end)) || null,
      });
    }
    return {
      items, state: { ...account.state, read, awaiting_history: awaiting, homeassistant_user: base }, complete: true,
      warning: [
        missing.length && `Home Assistant has no sensor called ${missing.join(' or ')} right now.`,
        gaps.length && `Home Assistant returned incomplete history for ${gaps.join(', ')}. These sensors will be checked again next sync.`,
      ].filter(Boolean).join(' ') || null,
      info: { titles: items.length, left_to_other_accounts: left },
    };
  },
};
