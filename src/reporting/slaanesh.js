// Slaanesh (github.com/h-quer/Slaanesh), a game list on a server of your own, through its REST API.
//
//  - It knows games by their IGDB number only, and has no sign-in: whoever reaches it can change it.
//  - Hours, a date and a rating belong to a playthrough there. A game with a finished or dropped status must
//    have one, and any other game must not, so hours go once a game is beaten, completed or dropped.
//  - Vestigo's playthrough carries a comment that says so, and only that one is changed. A game with
//    playthroughs of your own gets none, because the hours would count twice.
//  - A status is only changed while it is still what Vestigo last sent: one you set there stays.
import { dayKey } from '../services/stats.js';
import { ReportError, address, each, request } from './common.js';
import { libraryGames, PC_STORES } from './library.js';
import { consoleKey } from '../services/playedon.js';

export const NOTE = 'From Vestigo';
// what a status is called there at first, and the list it is on (both can be changed there)
const STATUS = { playing: ['Playing', 'playing'], paused: ['On Hold', 'playing'], beaten: ['Completed', 'played'], completed: ['Mastered', 'played'], dropped: ['Discarded', 'played'], backlog: ['Backlog', 'backlog'], wishlist: ['Wishlist', 'wishlist'] };
const FAMILY = { Steam: /^PC\b/, Xbox: /^Xbox/, PlayStation: /^PlayStation|^PSP/, Nintendo: /Nintendo|^Wii|^Game ?Boy|^Virtual Boy|^New Nintendo/ };
const PC_SHOPS = new Set(Object.values(PC_STORES));
/** Is Slaanesh's name for a platform (IGDB's) the one, or one of those, a copy of yours is on? */
const isOn = (theirs, yours) => (FAMILY[yours] ?? (PC_SHOPS.has(yours) ? FAMILY.Steam : null))?.test(theirs) || (consoleKey(yours) != null && consoleKey(yours) === consoleKey(theirs));
const unknown = () => new ReportError('Slaanesh gave an answer Vestigo does not know');
const parse = (sig) => { try { return JSON.parse(sig); } catch { return null; } };

function client(config, fetch) {
  return async function ask(method, path, body, also = []) {
    const { status, data } = await request(`${config.url}/api${path}`, { name: 'Slaanesh', method, body, fetch, also: [400, 404, 500] });
    if (status < 400 || also.includes(status)) return { status, data };
    if (typeof data?.error !== 'string') throw new ReportError(status === 404 ? 'Slaanesh was not found at that address' : `Slaanesh answered with an error (${status})`, { ...(status === 404 ? { field: 'url' } : {}), unsure: status >= 500 });
    throw new ReportError(`Slaanesh did not accept that: ${data.error.slice(0, 200).replace(/[.\s]+$/, '')}`, { unsure: status >= 500 });
  };
}

/** Its own name for each of Vestigo's statuses, and what it calls a playthrough that ended well or not. */
async function wording(ask) {
  const { data } = await ask('GET', '/statuses');
  if (!Array.isArray(data?.game) || !Array.isArray(data.playthrough) || data.game.some((s) => typeof s?.id !== 'string' || !Array.isArray(s.categories))) throw unknown();
  const played = new Set(data.game.filter((s) => s.categories.includes('played')).map((s) => s.id));
  const names = {};
  for (const [ours, [id, list]] of Object.entries(STATUS)) {
    const fits = data.game.filter((s) => s.categories.includes(list) && played.has(s.id) === (list === 'played'));
    names[ours] = (fits.find((s) => s.id === id) || (ours === 'dropped' ? fits.find((s) => s.is_positive === 0) : fits.find((s) => s.is_positive !== 0)))?.id || null;
  }
  names.again = data.game.find((s) => s.id === 'Re-playing' && s.categories.includes('played') && s.categories.includes('playing'))?.id || null;
  const ending = (id) => (data.playthrough.some((s) => s?.id === id) ? id : null);
  return { names, played, ending: { beaten: ending('finished'), completed: ending('finished'), dropped: ending('aborted') } };
}
async function library(ask) {
  const { data } = await ask('GET', '/games');
  if (!Array.isArray(data) || data.some((g) => !Number.isInteger(g?.igdb_id) || !Array.isArray(g.platforms) || !Array.isArray(g.playthrough_info))) throw unknown();
  return new Map(data.map((g) => [g.igdb_id, g]));
}

const same = (a, b) => ['date', 'platform', 'status_id', 'time_played_minutes', 'rating'].every((k) => ((k === 'status_id' ? a.playthrough_status : a[k]) ?? null) === (b[k] ?? null));

export const slaanesh = {
  id: 'slaanesh',
  label: 'Slaanesh',
  about: 'Your own Slaanesh list gets your games with their status, and your hours, rating and date once you finish or drop one.',
  site: 'https://github.com/h-quer/Slaanesh',
  onPhone: true,
  fields: [{ key: 'url', label: 'Your Slaanesh address', placeholder: 'http://192.168.1.20:8421' }],
  notes: [
    'Slaanesh keeps hours with a finished playthrough, so a game you are still playing goes with its status only.',
    'A status you set in Slaanesh stays. The others follow Vestigo. A game with playthroughs you logged there gets none from Vestigo.',
    'Only games matched to IGDB that have a status in Vestigo are sent.',
    'Slaanesh has no sign-in. Anyone who can open its address can change your list.',
    'A game removed from Vestigo stays in Slaanesh.',
    'If you use Vestigo on your phone and on a server, turn this on in only one of them.',
    'To bring your Slaanesh games into Vestigo, open /api/games at its address, save the page as a file and choose it under Settings › Import.',
  ],

  check: (config) => ({ url: address(config.url).replace(/\/api$/, '') }),
  where: (config) => new URL(config.url).host,

  rows({ db }) {
    // (what was sent, or may have been when no answer came: a status there that is one of these is ours to change)
    const before = new Map();
    for (const r of db.prepare("SELECT key, sig FROM reports_sent WHERE target IN ('slaanesh', 'slaanesh:trying')").all()) { const s = parse(r.sig); if (s) before.set(r.key, [...(before.get(r.key) || []), s]); }
    const rows = []; const seen = new Set(); let unmatched = 0;
    for (const g of libraryGames(db)) {
      if (!STATUS[g.status]) continue;
      if (!g.igdb_id) { unmatched++; continue; }
      if (seen.has(g.igdb_id)) continue; // (two copies in the library: Slaanesh holds a game once)
      seen.add(g.igdb_id);
      const over = STATUS[g.status][1] === 'played';
      const says = { status: g.status, ...(over ? { minutes: g.minutes || null, rating: g.rating ? Math.min(100, Math.round(g.rating * 10)) : null, date: (g.status !== 'dropped' && g.finished) || g.last_played || g.started } : {}) };
      // (by its IGDB number, as Slaanesh keeps it: one matched again here is another game there)
      const key = String(g.igdb_id);
      rows.push({ key, sig: JSON.stringify(says), title: g.title, game: g, says, before: before.get(key) || [] });
    }
    return { rows, unmatched };
  },

  batch: 25,
  async send(rows, { config, fetch, memo = new Map() }) {
    const ask = client(config, fetch);
    if (!memo.has('words')) memo.set('words', await wording(ask));
    const { names, played, ending } = memo.get('words');
    let there = await library(ask);
    // a new game first goes without a playthrough, because which consoles it may name is only known once it is there
    const fresh = new Set(); const missing = new Set();
    const finished = await each(rows, async (r) => {
      const id = r.game.igdb_id;
      if (there.has(id)) return;
      const over = played.has(names[r.says.status]);
      const status = over ? names.backlog : names[r.says.status];
      if (!status) return;
      const { status: code, data } = await ask('POST', '/games', { igdb_id: id, status }, [400, 404]);
      if (code === 404) { if (typeof data?.error !== 'string') throw new ReportError('Slaanesh was not found at that address', { field: 'url' }); missing.add(r.key); return; } // (IGDB took the game down)
      if (code === 400 && !/already in database/i.test(data?.error || '')) throw new ReportError(`Slaanesh did not accept that: ${String(data?.error || '').slice(0, 200)}`);
      fresh.add(id);
    });
    if (fresh.size) there = await library(ask);
    const went = new Set(finished);
    const done = await each(rows.filter((r) => went.has(r.key)), async (r) => {
      const g = there.get(r.game.igdb_id); const { says } = r; const want = names[says.status];
      if (!g && fresh.has(r.game.igdb_id)) throw unknown(); // (just added, so the list is not whole)
      if (!g || !want) return;
      // ours to change: what Vestigo set before, and the first step of adding a game that then broke off
      const ours = g.playthrough_info.find((p) => p?.comment === NOTE); const own = g.playthrough_info.some((p) => p && p.comment !== NOTE);
      const may = fresh.has(g.igdb_id) || r.before.some((b) => names[b.status] === g.game_status || (b.status === 'playing' && names.again === g.game_status))
        || (r.before.length > 0 && g.game_status === names.backlog && !g.playthrough_info.length);
      if (played.has(want)) {
        if (own) { if (may && g.game_status !== want) await ask('PUT', `/games/${g.igdb_id}`, { status: want, comment: g.comment, owned_vaults: g.owned_vaults }); return; }
        const status = may ? want : g.game_status;
        if (!played.has(status) || !g.platforms.length) return;
        const play = { date: says.date || ours?.date || dayKey(Date.now()), status_id: ending[says.status], time_played_minutes: says.minutes, rating: says.rating, version: ours?.version ?? null, comment: NOTE,
          platform: ours?.platform || g.platforms.find((p) => r.game.platforms.some((f) => isOn(p, f))) || g.platforms[0] };
        if (!ours) await ask('POST', '/playthroughs', { igdb_id: g.igdb_id, ...play, game_status: status });
        else if (!same(ours, play) || g.game_status !== status) await ask('PUT', `/playthroughs/${ours.uuid}`, { ...play, game_status: status });
        return;
      }
      if (!may) return;
      if (own) { if (says.status === 'playing' && names.again && g.game_status !== names.again) await ask('PUT', `/games/${g.igdb_id}`, { status: names.again, comment: g.comment, owned_vaults: g.owned_vaults }); return; }
      if (ours) await ask('DELETE', `/playthroughs/${ours.uuid}?target_status=${encodeURIComponent(want)}`);
      else if (g.game_status !== want) await ask('PUT', `/games/${g.igdb_id}`, { status: want, comment: g.comment, owned_vaults: g.owned_vaults });
    });
    return done.map((key) => (missing.has(key) ? { key, passed: true } : key));
  },
  async test({ config, fetch }) {
    const ask = client(config, fetch);
    await wording(ask); const n = (await library(ask)).size;
    return `Slaanesh answered. It has ${n} ${n === 1 ? 'game' : 'games'}.`;
  },
};
