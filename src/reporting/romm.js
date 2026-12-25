// RomM (github.com/rommapp/romm), the self-hosted ROM library, through its own play session API.
//
// It gets sessions, not totals: each one Vestigo knows the real start and end of, for a game that is
// in your RomM library, on the console the file is for. RomM keeps one session per ROM and start, so
// one sent twice is refused there and does no harm. Its sync into Vestigo knows them by the ROM and the
// start that are remembered here, so what was sent never comes back as new play (providers/romm.js).
import { ReportError, address, request, START, END } from './common.js';
import { rommEcho, rommKey } from '../providers/romm.js';
import { copyConsoles, isConsole } from '../services/legends/consoles.js';
import { playedOn } from '../services/playedon.js';
import { normalizeTitle } from '../services/titles.js';

const PC = new Set(['pc', 'steam', 'mac']);
const place = (key) => (PC.has(key) ? 'pc' : key);
const parse = (s) => { try { return JSON.parse(s || '{}') || {}; } catch { return {}; } };

/** The consoles a session can have been on, or null when nothing says. */
function consolesOf(s) {
  const named = s.device && playedOn(s.device).platform;
  if (named && isConsole(named)) return [named];
  const meta = parse(s.meta);
  if (meta.played_on) return [place(playedOn(meta.played_on).platform)];
  const c = copyConsoles(s.platform, meta);
  if (c.keys.length) return c.keys;
  return c.inherit || !c.place ? null : [place(c.place)];
}

const ask = (config, path, opts = {}) => request(`${config.url}/api${path}`, {
  name: 'RomM', method: 'GET', ...opts, headers: { Authorization: `Bearer ${config.token}` },
});

/** The ROM a game is in RomM: { id } for the console it was played on, or null. */
async function findRom(row, { config, fetch }) {
  const wanted = normalizeTitle(row.title);
  const same = (r) => (row.igdb && r.igdb_id ? r.igdb_id === row.igdb : [r.name, r.fs_name_no_tags].some((n) => n && normalizeTitle(n) === wanted));
  const fits = (list) => {
    const found = list.filter((r) => Number.isSafeInteger(r?.id) && same(r)).map((r) => ({ id: r.id, on: place(rommKey(r.platform_slug)) })).sort((a, b) => a.id - b.id);
    if (row.consoles) return found.find((r) => row.consoles.includes(r.on)) || null;
    // the console is not known: only when RomM has the game for one alone
    return new Set(found.map((r) => r.on)).size === 1 ? found[0] : null;
  };
  // (RomM reads "|" as "or")
  const q = new URLSearchParams({ search_term: row.title.replace(/\|/g, ' '), limit: '100', with_char_index: 'false', with_rom_id_index: 'false', with_total: 'false', with_provider_metadata: 'false' });
  const page = await ask(config, `/roms?${q}`, { fetch });
  if (!Array.isArray(page?.items)) throw new ReportError('RomM returned no list of games. Update RomM to its latest version');
  const hit = fits(page.items);
  if (hit || !row.igdb) return hit;
  // a name RomM writes another way: by its IGDB id
  const one = await ask(config, `/roms/by-metadata-provider?igdb_id=${row.igdb}`, { fetch, fine: [404] });
  return one && row.consoles ? fits([one]) : null;
}

export const romm = {
  id: 'romm',
  label: 'RomM',
  about: 'Your RomM server gets play sessions it didn’t see itself, such as retro games you timed or logged in Vestigo.',
  site: 'https://github.com/rommapp/romm',
  onPhone: false,
  unit: 'session',
  offer: 'Only those whose game is in your RomM library are added.',
  keep: true,
  fields: [
    { key: 'url', label: 'Your RomM address', placeholder: 'http://192.168.1.20:8080', help: 'The address you open RomM at, as this app can reach it.' },
    { key: 'token', label: 'Client API token', secret: true, placeholder: 'rmm_...', help: 'In RomM, open Client API Tokens and create one that can read ROMs and write your ROM data (roms.read, roms.user.write).' },
  ],
  notes: [
    'Only sessions with a real start and end are sent, and only when the game is in your RomM library for the console you played it on.',
    'Sessions that came from RomM are never sent back, and what Vestigo sends isn’t counted again when it syncs with RomM.',
    'Playing a game again makes RomM change it from finished to incomplete. RomM does that for any new session.',
    'Changing or deleting a session in Vestigo later doesn’t change it in RomM.',
  ],

  check(config) {
    const url = address(config.url);
    if (!/^\S+$/.test(config.token)) throw new ReportError('Check the token: it has no spaces in it', { status: 400, field: 'token' });
    return { url, token: config.token };
  },
  where: (config) => { const u = new URL(config.url); return `${u.host}${u.pathname.replace(/\/$/, '')}`; },

  rows({ db, config }) {
    const at = this.where(config);
    const list = db.prepare(`SELECT s.entry_id, ${START} started_at, ${END} ended_at, s.minutes, s.device, e.platform, e.meta, g.title, m.igdb_id
      FROM sessions s JOIN entries e ON e.id = s.entry_id JOIN games g ON g.id = e.game_id LEFT JOIN game_meta m ON m.game_id = g.id
      WHERE s.kind = 'play' AND ${START} IS NOT NULL AND ${END} > ${START} AND s.minutes > 0
        AND e.excluded = 0 AND g.hidden = 0 AND e.platform != 'romm' ORDER BY ${START}`).all();
    // (once: RomM keeps the first of two with the same start, so a second send could change nothing)
    return { rows: list.map((s) => ({ key: `${at}|${s.entry_id}|${s.started_at}`, sig: 'left out', once: true, title: s.title, igdb: s.igdb_id || null, consoles: consolesOf(s), start: s.started_at, end: s.ended_at, minutes: s.minutes })) };
  },

  batch: 100,
  async send(rows, { config, fetch, memo, trying }) {
    const go = []; const settled = [];
    for (const row of rows) {
      const game = JSON.stringify([row.title, row.igdb, row.consoles]);
      if (!memo.has(game)) memo.set(game, await findRom(row, { config, fetch }));
      const rom = memo.get(game);
      if (rom) go.push({ row, rom: rom.id }); else settled.push({ key: row.key, sig: 'no match', passed: true });
    }
    if (!go.length) return settled;
    // noted before they leave: when the answer is lost, a sync from RomM still knows them as Vestigo's own
    trying?.(go.map(({ row, rom }) => ({ key: row.key, sig: rommEcho(rom, row.start) })));
    const reply = await ask(config, '/play-sessions', {
      fetch, method: 'POST',
      body: { sessions: go.map(({ row, rom }) => ({
        rom_id: rom, start_time: new Date(row.start).toISOString(), end_time: new Date(row.end).toISOString(),
        duration_ms: Math.min(row.end - row.start, Math.round(row.minutes * 60_000)),
      })) },
    });
    if (!Array.isArray(reply?.results)) throw new ReportError('RomM didn’t say what it did with the sessions. Update RomM to its latest version');
    for (const r of reply.results) {
      const one = go[r?.index];
      // (an error is tried again with the next send)
      if (one && (r.status === 'created' || r.status === 'duplicate')) settled.push({ key: one.row.key, sig: rommEcho(one.rom, one.row.start), passed: false });
    }
    return settled;
  },

  async test({ config, fetch }) {
    const page = await ask(config, '/roms?limit=1&with_char_index=false&with_rom_id_index=false&with_provider_metadata=false', { fetch });
    if (!Array.isArray(page?.items)) throw new ReportError('That address answered, but not as RomM does');
    // no sessions at all: RomM refuses it (400) only after it has checked that the token may write
    await ask(config, '/play-sessions', { fetch, method: 'POST', body: { sessions: [] }, fine: [400] });
    return 'RomM is connected. Turn it on to start sending.';
  },
};
