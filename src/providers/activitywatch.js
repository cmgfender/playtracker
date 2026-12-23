import { ProviderError } from './http.js';
import { baseUrl, addressProblem } from './address.js';
import { exactSession, sittings } from '../services/sync/exact.js';
import { normalizeTitle } from '../services/titles.js';
import { text } from '../services/achievements.js';

// ActivityWatch (activitywatch.net), a time tracker that keeps on your own PC which window was in
// front and when. You say which program is which game; only those programs are asked for, so nothing
// else you do on the PC is read. That covers games from any store, or none.
const MIN = 60_000;
const YEAR = 365 * 86_400_000;
const SETTLED = 10 * MIN; // a sitting is over once nothing was added to it for this long
const FIRST = Date.UTC(2016, 0, 1); // (before ActivityWatch existed)

/** "game.exe = Game" lines as [{ program, title }], the first line for a program wins. */
export function programsOf(value) {
  const seen = new Set(); const out = [];
  for (const line of String(value ?? '').split(/[\n;]+/)) {
    const m = /^\s*"?([^="]{1,200}?)"?\s*=\s*(.{1,300}?)\s*$/.exec(line);
    if (!m || !normalizeTitle(m[2]) || seen.has(m[1].toLowerCase())) continue;
    seen.add(m[1].toLowerCase());
    out.push({ program: m[1], title: m[2] });
  }
  return out;
}
const lines = (value) => String(value ?? '').split(/[\n;]+/).filter((l) => l.trim()).length;
const time = (v) => { const t = Date.parse(String(v ?? '')); return Number.isFinite(t) ? t : null; };
const spell = (e) => { const start = time(e?.timestamp); const ms = Number(e?.duration) * 1000; return start && ms > 0 ? { start, end: start + ms, app: String(e.data?.app ?? '').toLowerCase() } : null; };
const quoted = (s) => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

export const activitywatch = {
  id: 'activitywatch',
  label: 'ActivityWatch',
  group: 'server',
  exact: true, // every session comes with its own start and end
  fields: [
    { key: 'url', label: 'ActivityWatch address', type: 'text', required: true, placeholder: 'http://192.168.1.30:5600', help: 'Your PC’s address. For another device to reach it, set the server’s address to 0.0.0.0 in ActivityWatch’s settings file.' },
    { key: 'programs', label: 'Which program is which game', type: 'textarea', required: true, placeholder: 'Hades.exe = Hades\nwitcher3.exe = The Witcher 3: Wild Hunt', help: 'One on each line: the program as ActivityWatch shows it under Top Applications, an equals sign, then the game.' },
    { key: 'key', label: 'API key', type: 'password', required: false, help: 'Only if you set one in ActivityWatch.' },
  ],
  need: 'A PC that runs ActivityWatch',
  minutes: 5,
  about: 'PC games from any store, or none, on a PC that runs ActivityWatch: every session with its real start and end.',
  notes: 'The time each game’s window was in front. Only the programs you name are read. Games another of your accounts already reads are left out.',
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
    rate_limit: 'none (your own PC)',
    limitations: [
      'A game left open in front, paused, counts as played.',
      'Games that Steam, Xbox, PlayStation, Nintendo, RetroAchievements, RomM, GameVault, Drop or Gaseous reads here are left to that account.',
      'While your PC is off nothing is read. The next sync catches up.',
    ],
  },

  checkConfig: (config) => {
    const url = addressProblem(config.url);
    if (url) return { field: 'url', message: url };
    const n = programsOf(config.programs).length;
    if (!n) return { field: 'programs', message: 'Name at least one program and its game, such as Hades.exe = Hades' };
    return n < lines(config.programs) ? { field: 'programs', message: 'Each line needs a program, an equals sign and a game, and each program only once' } : null;
  },

  async fetchLibrary(account, ctx) {
    const cfg = account.config;
    const programs = programsOf(cfg.programs);
    if (!cfg.url || !programs.length) throw new ProviderError('An ActivityWatch address and at least one program are required', { auth: true });
    const base = baseUrl(cfg.url);
    const ask = async (path, body) => {
      try {
        return await ctx.http(`${base}/api/0${path}`, {
          method: body ? 'POST' : 'GET', redirect: 'manual', ...(body ? { body: JSON.stringify(body) } : {}),
          headers: { Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cfg.key ? { Authorization: `Bearer ${String(cfg.key).trim()}` } : {}) },
        }, { timeoutMs: 30_000, retries: 0, leftMs: ctx.leftMs });
      } catch (err) {
        if (err.status === 401 || err.status === 403) throw new ProviderError('ActivityWatch asks for an API key, or turned this one down.', { status: err.status, auth: true, field: 'key' });
        if (err.status === 400 && !body) throw new ProviderError('ActivityWatch only answers its own PC. Set its server’s address to 0.0.0.0 in its settings file, then restart it.', { status: 400, field: 'url' });
        if (err.status >= 300 && err.status < 400 || err.status === 404 || /invalid JSON/.test(err.message)) throw new ProviderError(`${base} answered, but not as ActivityWatch does. Check the address.`, { status: err.status, field: 'url' });
        throw err;
      }
    };
    let buckets;
    try { buckets = await ask('/buckets/'); } catch (err) {
      // (a PC that is off is no fault: what it kept is read when it is back)
      if (!account.id || err.status || err.outOfTime) throw err;
      return { items: [], state: { ...account.state }, warning: 'Your PC did not answer. It is read when it is on again.', complete: false, info: { titles: 0 } };
    }
    if (!buckets || typeof buckets !== 'object' || Array.isArray(buckets)) throw new ProviderError(`${base} answered, but not as ActivityWatch does. Check the address.`, { field: 'url' });
    const watchers = Object.entries(buckets).filter(([, b]) => b?.type === 'currentwindow').map(([id, b]) => ({ id, created: time(b.created) || FIRST }));
    if (!watchers.length) throw new ProviderError('ActivityWatch has no window watcher running, so it does not know which game was open.', { field: 'url' });

    const unknown = () => new ProviderError('ActivityWatch gave an answer Vestigo does not know. Your saved games are unchanged.');
    const now = Date.now();
    const read = {}; // { watcher: { program: how far it was read } }, for the programs still named
    const games = new Map();
    for (const w of watchers) {
      const was = account.state?.read?.[w.id] || {};
      const at = read[w.id] = {};
      for (const p of programs) at[p.program.toLowerCase()] = was[p.program.toLowerCase()] || 0;
      const list = await ask(`/buckets/${encodeURIComponent(w.id)}/events?limit=1`);
      if (!Array.isArray(list)) throw unknown();
      const [latest] = list;
      const upto = Math.min(now, spell(latest)?.end || time(latest?.timestamp) || 0);
      const spells = [];
      const from = Math.max(FIRST, Math.min(...Object.values(at)));
      // (its two servers read a backslash in a query differently, so none is used: a special character is
      // asked for as "any character", and the names are compared exactly below)
      const wanted = `(?i)^(?:${programs.map((p) => p.program.replace(/[\\^$.*+?()[\]{}|"]/g, '.')).join('|')})$`;
      for (let a = from; a < upto; a += YEAR) {
        if (a + YEAR < w.created && a + YEAR < upto) continue; // (events can be older than their bucket by a little, not by a year)
        const r = await ask('/query/', { query: [`events = query_bucket(${quoted(w.id)});`, `events = filter_keyvals_regex(events, "app", ${quoted(wanted)});`, 'RETURN = events;'], timeperiods: [`${new Date(a).toISOString()}/${new Date(Math.min(a + YEAR, upto + 1000)).toISOString()}`] });
        if (!Array.isArray(r?.[0])) throw unknown();
        spells.push(...r[0].map(spell).filter(Boolean));
      }
      const byTitle = new Map();
      for (const p of programs) {
        const k = normalizeTitle(p.title);
        if (!byTitle.has(k)) byTitle.set(k, { title: p.title, names: new Set() });
        byTitle.get(k).names.add(p.program.toLowerCase());
      }
      for (const [k, g] of byTitle) {
        const list = sittings(spells.filter((s) => g.names.has(s.app) && s.start >= at[s.app]));
        // (one that may still be going on waits, whole, for a later sync)
        const open = list.length && list[list.length - 1].end > now - SETTLED ? list.pop() : null;
        for (const name of g.names) at[name] = Math.max(at[name], open ? open.start : upto);
        if (!games.has(k)) games.set(k, { title: g.title, sessions: [] });
        for (const s of list) { const one = exactSession({ key: `${w.id}:${s.start}`, ...s }, now); if (one) games.get(k).sessions.push(one); }
      }
    }
    const items = []; let left = 0;
    for (const [extId, g] of games) {
      if (ctx.elsewhere?.(g.title)) { left++; continue; }
      const existing = ctx.getEntry(extId);
      const { sessions } = g;
      if (!existing && !sessions.length) continue;
      items.push({
        extId, title: text(g.title, 300), iconUrl: null, coverUrl: null, sessions,
        playtimeMin: (existing?.playtime_min || 0) + sessions.reduce((n, s) => n + s.minutes, 0),
        lastPlayedAt: Math.max(existing?.last_played_at || 0, ...sessions.map((s) => s.end)) || null,
      });
    }
    return { items, state: { ...account.state, read }, complete: true, info: { titles: items.length, left_to_other_accounts: left } };
  },
};
