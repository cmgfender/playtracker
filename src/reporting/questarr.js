// Questarr (github.com/Doezer/Questarr), the self-hosted game library: your play sessions, with their
// real start and end, through the integration API its Playnite add-on uses.
//
//  - Each session goes once. Questarr knows one it already has by its game and start.
//  - It never adds a game, so a session waits until its game is in your Questarr library.
//  - Steam's sessions stay out: Questarr reads Steam's hours itself, and would count them twice.
import { ReportError, address, each, request, START, END } from './common.js';
import { normalizeTitle } from '../services/titles.js';

const OWN = ['steam', 'questarr']; // what Questarr counts by itself, or told us
const DAY = 86_400_000;
const ask = (config, method, path, { body, also, fetch } = {}) => request(`${config.url}/api/integration${path}`, { name: 'Questarr', method, body, also, fetch, headers: { Authorization: `Bearer ${config.key}` } });

export const questarr = {
  id: 'questarr',
  label: 'Questarr',
  about: 'Your own Questarr server gets your play sessions, with the time each one started and ended.',
  site: 'https://github.com/Doezer/Questarr',
  onPhone: false, // (Questarr also finds and downloads games, which an App Store app should not lead to)
  unit: 'session',
  fields: [
    { key: 'url', label: 'Your Questarr address', placeholder: 'http://192.168.1.20:5000', help: 'The address you open Questarr at.' },
    { key: 'key', label: 'API key', secret: true, placeholder: '', help: 'Make one in Questarr’s settings, with permission to write to the library.' },
  ],
  notes: [
    'Only sessions with a known start and end are sent. Hours from before Vestigo are not.',
    'Steam sessions are left out, because Questarr reads your Steam hours itself.',
    'A session waits until its game is in your Questarr library.',
    'A session you change or delete in Vestigo later is not changed in Questarr.',
    'If Questarr also gets sessions from its Playnite add-on, the same play can show twice there.',
  ],

  check: (config) => ({ url: address(config.url), key: String(config.key || '').replace(/^Bearer\s+/i, '') }),
  where: (config) => new URL(config.url).host,

  rows({ db }) {
    const all = db.prepare(`SELECT s.id, s.created_at, ${START} started_at, ${END} ended_at, s.minutes, g.id game_id, g.title,
        (SELECT x.ext_id FROM entries x WHERE x.game_id = g.id AND x.platform = 'steam' AND x.ext_id GLOB '[1-9]*' LIMIT 1) steam_id
      FROM sessions s JOIN entries e ON e.id = s.entry_id JOIN games g ON g.id = e.game_id
      WHERE s.kind = 'play' AND s.source <> 'inferred' AND ${START} IS NOT NULL AND ${END} > ${START} AND s.minutes >= 1
        AND e.excluded = 0 AND g.hidden = 0 AND e.platform NOT IN (${OWN.map(() => '?').join(', ')})
      ORDER BY ${START}`).all(...OWN);
    return { rows: all.filter((s) => s.ended_at <= Date.now()).map((s) => ({
      // (the id of a deleted session is used again, so its id alone is not enough; the start tells our
      // own sessions apart when a Questarr account is read)
      key: `${s.id}:${s.created_at}`, sig: String(s.started_at), once: true, title: s.title, steam: Number(s.steam_id) || null,
      // (played minutes, not the whole span: a pause in the middle is no play)
      start: s.started_at, end: Math.min(s.ended_at, s.started_at + Math.min(DAY, Math.round(s.minutes * 60_000))),
    })) };
  },

  gap: 210, // ms between sessions: Questarr takes 300 requests a minute
  batch: 100,
  async send(rows, { config, fetch }) {
    const library = await ask(config, 'GET', '/library?includeHidden=true', { fetch });
    if (!Array.isArray(library?.games)) throw new ReportError('That address answered, but not as Questarr does');
    const byTitle = new Map(); const bySteam = new Map();
    for (const g of library.games.filter((x) => x?.id)) {
      const t = normalizeTitle(g.title || '');
      if (t && !byTitle.has(t)) byTitle.set(t, g.id);
      if (g.steamAppId) bySteam.set(Number(g.steamAppId), g.id);
    }
    return each(rows, async (r) => {
      const gameId = bySteam.get(r.steam) ?? byTitle.get(normalizeTitle(r.title));
      if (!gameId) return false;
      if (questarr.gap) await new Promise((ok) => setTimeout(ok, questarr.gap));
      const { status } = await ask(config, 'POST', '/play-sessions', { fetch, also: [400, 404], body: { gameId, startedAt: new Date(r.start).toISOString(), endedAt: new Date(r.end).toISOString() } });
      return status < 400;
    });
  },
  async test({ config, fetch }) {
    const r = await ask(config, 'GET', '/ping', { fetch });
    if (r?.service !== 'questarr') throw new ReportError('That address answered, but not as Questarr does');
    if (r.usingApiKey && r.scope && !['library:write', 'all'].includes(r.scope)) throw new ReportError('That Questarr key can’t add sessions. Make one that can write to the library', { field: 'key' });
    return 'Questarr answered. Sessions can be sent.';
  },
};
