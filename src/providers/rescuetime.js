import { ProviderError } from './http.js';
import { exactSession, sittings } from '../services/sync/exact.js';
import { normalizeTitle } from '../services/titles.js';
import { text } from '../services/achievements.js';
import { programsOf } from './activitywatch.js';

// RescueTime (rescuetime.com), which logs how long each program on a computer was in use. You say which
// program is which game, and each is asked for by name, so nothing else it logged is read. It answers
// in parts of five minutes: how many seconds of each the program was used.
const API = 'https://www.rescuetime.com/anapi/data';
const MIN = 60_000;
const HOUR = 60 * MIN;
const PART = 5 * MIN;
const BACK = 92; // days read the first time (what its free plan keeps)
const STEP = 31; // days asked for at once
const LATE = 7; // days a computer can be offline and still have its play read
const SETTLED = HOUR; // (a computer sends what it logged every 3 to 30 minutes)
const MOST = 40; // programs, each being a request

const lines = (value) => String(value ?? '').split(/[\n;]+/).filter((l) => l.trim()).length;
const pad = (n) => String(n).padStart(2, '0');
const dayOf = (t) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const plusDays = (t, n) => { const d = new Date(t); d.setDate(d.getDate() + n); return d.getTime(); };

/** Its rows as spells of play. A row's time is the clock where you are, with no zone: this server's is used. */
export function partsOf(answer, program) {
  const heads = Array.isArray(answer?.row_headers) ? answer.row_headers.map((h) => String(h).toLowerCase()) : null;
  if (!heads || !Array.isArray(answer.rows)) return null;
  const at = heads.findIndex((h) => h === 'date'); const secs = heads.findIndex((h) => h.startsWith('time spent')); const what = heads.indexOf('activity');
  if (at < 0 || secs < 0) return answer.rows.length ? null : [];
  const out = new Map();
  for (const r of answer.rows) {
    if (!Array.isArray(r) || (what >= 0 && String(r[what] ?? '').toLowerCase() !== program.toLowerCase())) continue;
    const m = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d)/.exec(String(r[at] ?? ''));
    const ms = Number(r[secs]) * 1000;
    if (!m || !(ms > 0)) continue;
    const start = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]).getTime();
    // (two computers at once give a part two rows: it is still five minutes at most)
    out.set(start, Math.min(PART, (out.get(start) || 0) + ms));
  }
  return [...out].map(([start, ms]) => ({ start, end: start + ms })).sort((a, b) => a.start - b.start);
}

export const rescuetime = {
  id: 'rescuetime',
  label: 'RescueTime',
  group: 'tracker',
  exact: true, // every session comes with its own start and end
  fields: [
    { key: 'key', label: 'API key', type: 'password', required: true, help: 'Create one at rescuetime.com/anapi/manage, for the Analytic Data API.' },
    { key: 'programs', label: 'Which program is which game', type: 'textarea', required: true, placeholder: 'hades = Hades\nwitcher3 = The Witcher 3: Wild Hunt', help: 'One on each line: the program exactly as RescueTime lists it under Applications & Websites, an equals sign, then the game.' },
  ],
  need: 'RescueTime on your PC or Mac',
  minutes: 5,
  about: 'Games from any store, or none, on a computer that runs RescueTime: every session, to within five minutes.',
  notes: 'Only the programs you name are read. Games another of your accounts already reads are left out.',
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
    last_played: 'the end of the latest session, to within five minutes',
    first_played: 'the start of the first session',
    play_count: null,
    per_device: null,
    presence: null,
    history_anchors: null,
    achievements: null,
    rate_limit: 'not published; one request for each program you name',
    limitations: [
      'Times are to within five minutes, and a session shows up an hour or more after it ends.',
      'RescueTime gives times without a time zone. They are taken for this server’s, so both need the same one.',
      'The first sync reads the last three months.',
      'Games that Steam, Xbox, PlayStation, Nintendo, RetroAchievements, RomM, GameVault, Drop or Gaseous reads here are left to that account.',
    ],
  },

  checkConfig: (config) => {
    const n = programsOf(config.programs).length;
    if (!n) return { field: 'programs', message: 'Name at least one program and its game, such as hades = Hades' };
    if (n < lines(config.programs)) return { field: 'programs', message: 'Each line needs a program, an equals sign and a game, and each program only once' };
    return n > MOST ? { field: 'programs', message: `Name ${MOST} programs at most` } : null;
  },

  async fetchLibrary(account, ctx) {
    const cfg = account.config;
    const programs = programsOf(cfg.programs).slice(0, MOST);
    const key = String(cfg.key || '').trim();
    if (!key || !programs.length) throw new ProviderError('A RescueTime API key and at least one program are required', { auth: true });
    const refused = (status) => new ProviderError('RescueTime turned down the API key. Create a new one there.', { status, auth: true, field: 'key' });
    const ask = async (program, from, to) => {
      let r;
      try {
        r = await ctx.http(`${API}?${new URLSearchParams({ format: 'json', perspective: 'interval', restrict_kind: 'activity', resolution_time: 'minute', restrict_begin: from, restrict_end: to, restrict_thing: program })}`,
          { redirect: 'manual', headers: { Accept: 'application/json', Authorization: `Bearer ${key}` } }, { timeoutMs: 30_000, leftMs: ctx.leftMs });
      } catch (err) {
        if ([400, 401, 403].includes(err.status)) throw refused(err.status);
        throw err;
      }
      if (r?.error) {
        if (/key/i.test(`${r.error} ${r.messages ?? ''}`)) throw refused(null);
        throw new ProviderError('RescueTime could not answer. Your saved games are unchanged.');
      }
      const parts = partsOf(r, program);
      if (!parts) throw new ProviderError('RescueTime gave an answer Vestigo does not know. Your saved games are unchanged.');
      return parts;
    };

    const now = Date.now();
    const read = {}; // { program: how far its play was taken in }, for the programs still named
    const games = new Map();
    for (const p of programs) {
      const name = p.program.toLowerCase();
      // (it follows the play taken in and not the clock, because a computer can send its play days later)
      const was = account.state?.read?.[name];
      const from = read[name] = was ? Math.max(was, plusDays(now, -LATE)) : plusDays(now, -BACK);
      const k = normalizeTitle(p.title);
      if (!games.has(k)) games.set(k, { title: p.title, parts: [] });
      for (let a = from; dayOf(a) <= dayOf(now); a = plusDays(a, STEP)) {
        const to = [dayOf(plusDays(a, STEP - 1)), dayOf(now)].sort()[0];
        for (const part of await ask(p.program, dayOf(a), to)) if (part.start >= from) games.get(k).parts.push({ ...part, name });
      }
    }

    const items = []; let left = 0;
    for (const [extId, g] of games) {
      const list = sittings(g.parts);
      // (one that may still be going on waits, whole, for a later sync)
      while (list.length && list[list.length - 1].end > now - SETTLED) list.pop();
      const upto = list[list.length - 1]?.end;
      for (const part of g.parts) if (part.start < upto) read[part.name] = Math.max(read[part.name], part.start + PART);
      if (ctx.elsewhere?.(g.title)) { left++; continue; }
      const existing = ctx.getEntry(extId);
      const sessions = list.map((s) => exactSession({ key: s.start, ...s }, now)).filter(Boolean);
      if (!sessions.length) continue;
      items.push({
        extId, title: text(g.title, 300), iconUrl: null, coverUrl: null, sessions,
        playtimeMin: (existing?.playtime_min || 0) + sessions.reduce((n, s) => n + s.minutes, 0),
        lastPlayedAt: Math.max(existing?.last_played_at || 0, ...sessions.map((s) => s.end)) || null,
      });
    }
    return { items, state: { ...account.state, read }, complete: true, info: { titles: items.length, left_to_other_accounts: left } };
  },
};
