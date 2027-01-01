// Floppy (github.com/dannyvfilms/Floppy), a media tracker on a server of your own, through its REST API.
//
//  - Each game gets one entry whose source says Vestigo, and that one follows your library. Its status,
//    rating and dates are changed only while they are empty or still what Vestigo last sent.
//  - A game you already track there gets no second entry, because its hours would count twice. Its one entry
//    only gains: more time, an empty rating or date filled, a plan started. With several entries it is left alone.
//  - A game IGDB knows goes to its IGDB entry, which Floppy looks up itself. Others are added by hand.
import { createHash } from 'node:crypto';
import { ReportError, address, request } from './common.js';
import { gameNames, libraryGames } from './library.js';
import { normalizeTitle } from '../services/titles.js';
import { dayKey } from '../services/stats.js';

const STATUS = { playing: 'In progress', beaten: 'Completed', completed: 'Completed', paused: 'Paused', dropped: 'Dropped', backlog: 'Planning', wishlist: 'Planning' };
const CODES = ['Planning', 'In progress', 'Paused', 'Completed', 'Dropped']; // (it answers with the number)
export const SOURCE = 'Vestigo';
/** Vestigo's own entry, also when Floppy read it from Vestigo by itself (it writes the name in small letters). */
const isOurs = (source) => String(source || '').trim().toLowerCase() === 'vestigo';
const PAGE = 500;
const unknown = () => new ReportError('Floppy gave an answer Vestigo does not know');
const LONG = 255; // (the longest title it keeps)
const parse = (sig) => { try { return JSON.parse(sig); } catch { return null; } };
/** Time to add. (A bare number is hours when an entry is added, and minutes when one is changed.) */
const spell = (minutes) => `${Math.floor(minutes / 60)}h ${minutes % 60}min`;
// A date or a local midnight already says which calendar day it is. If the server
// converted midnight to UTC, allow only the actual range of midnight offsets.
// A wider tolerance mistakes a small edit in Floppy for our own last write.
const sameDay = (at, day) => {
  if (!day || typeof at !== 'string') return false;
  if (/^\d{4}-\d\d-\d\d(?:T00:00(?::00(?:\.0+)?)?(?:Z|[+-]\d\d:\d\d)?)?$/.test(at)) return at.slice(0,10) === day;
  if (!/(?:Z|[+-]00:00)$/.test(at)) return false;
  const offset = Date.parse(at) - Date.parse(`${day}T00:00:00Z`);
  return offset >= -14 * 3600_000 && offset <= 12 * 3600_000 && offset % 900_000 === 0;
};

function client(config, fetch) {
  return async function ask(method, path, body, { also = [], headers = {} } = {}) {
    const { status, data } = await request(`${config.url}/api/v1${path}`, { name: 'Floppy', method, body, fetch, timeout: 60_000, also: [400, 401, 403, 404, 409, 422, ...also], headers: { Authorization: `Bearer ${config.token}`, ...headers } });
    // (403 is its answer to a wrong token, and to one without the right permission)
    if (status === 401 || status === 403) throw new ReportError('Floppy turned down the token. It needs to be able to read and change saved items', { field: 'token' });
    if (also.includes(status)) return { status, data };
    if (status === 404) throw new ReportError('Floppy was not found at that address', { field: 'url' });
    if (status >= 400) throw new ReportError(`Floppy did not accept that${typeof data?.detail === 'string' ? `: ${data.detail.slice(0, 200).replace(/[.\s]+$/, '')}` : ''}`);
    return { status, data };
  };
}

/** Every entry of every game there, once a send. */
async function library(ask) {
  const all = new Map(); let at = 0;
  for (;;) {
    const { data } = await ask('GET', `/media/game/?separate_entries=1&limit=${PAGE}&offset=${at}`);
    const total = data?.pagination?.total;
    if (!Array.isArray(data?.results) || !Number.isInteger(total)) throw unknown();
    for (const e of data.results) {
      if (!Number.isInteger(e?.consumption_id) || typeof e.item?.source !== 'string' || e.item.media_id == null) throw unknown();
      all.set(e.consumption_id, e);
    }
    at += data.results.length;
    if (at >= total) return [...all.values()];
    if (!data.results.length) throw unknown();
  }
}
function matcher(entries) {
  const games = new Map(); const byTitle = new Map();
  for (const e of entries) {
    const id = `${e.item.source}/${e.item.media_id}`;
    if (!games.has(id)) {
      games.set(id, []);
      const t = normalizeTitle(String(e.item.title || ''));
      if (t) byTitle.set(t, [...(byTitle.get(t) || []), id]);
    }
    games.get(id).push(e);
  }
  return (g) => {
    const own = g.igdb_id && games.get(`igdb/${g.igdb_id}`);
    if (own) return own;
    // (two games that IGDB tells apart are never one, whatever they are called)
    const id = (byTitle.get(normalizeTitle(g.title.slice(0, LONG))) || []).find((x) => !g.igdb_id || !x.startsWith('igdb/'));
    return id ? games.get(id) : null;
  };
}

/** What to change in an entry there, or null. ours: it is Vestigo's own; before: what was sent, or may have been. */
export function changes(there, says, before, ours) {
  const out = {}; const now = CODES[there.status]; const minutes = there.progress || 0;
  if (ours ? minutes !== says.minutes : minutes < says.minutes) out.progress = says.minutes;
  if (says.status && says.status !== now && (ours ? before.some((b) => b.status === now) : now === 'Planning')) out.status = says.status;
  const score = there.score ?? null;
  if (score !== says.score && (score === null || (ours && before.some((b) => b.score === score)))) out.score = says.score;
  for (const k of ['start_date', 'end_date']) {
    const was = there[k] ?? null;
    if (was === null ? says[k] : ours && !sameDay(was, says[k]) && before.some((b) => sameDay(was, b[k]))) out[k] = says[k];
  }
  return Object.keys(out).length ? out : null;
}

export const floppy = {
  id: 'floppy',
  label: 'Floppy',
  about: 'Your own Floppy gets your games with their status, hours, rating and dates. What you track there yourself is kept.',
  site: 'https://github.com/dannyvfilms/Floppy',
  onPhone: true,
  fields: [
    { key: 'url', label: 'Your Floppy address', placeholder: 'http://192.168.1.20:8000' },
    { key: 'token', label: 'App token', secret: true, placeholder: '', help: 'Create one in Floppy under Settings › Access & Tokens.' },
  ],
  notes: [
    'Each game gets one entry with the source “Vestigo”. Its hours follow Vestigo. A status, rating or date you change there stays.',
    'A game you already track in Floppy gets no second entry. Its entry only gains: more time, and a rating or date that was empty.',
    'A game you track there with several entries is left alone.',
    'Floppy looks up each game on IGDB, so the first send can take a while.',
    'A game removed from Vestigo stays in Floppy, and so does the entry of one you match to another game.',
    'If Floppy already reads your games from Vestigo, leave this off. A game IGDB doesn’t know could end up there twice.',
    'If you use Vestigo on your phone and on a server, turn this on in only one of them.',
    'To bring your Floppy games into Vestigo, export a CSV there and choose the file under Settings › Import. Hours that came from Vestigo stay out.',
  ],

  check: (config) => ({ url: address(config.url).replace(/\/api(\/v1)?$/, ''), token: String(config.token || '').trim().replace(/^Bearer\s+/i, '') }),
  where: (config) => new URL(config.url).host,

  rows({ db, settings }) {
    const names = gameNames({ db, settings });
    const before = new Map();
    for (const r of db.prepare("SELECT key, sig FROM reports_sent WHERE target IN ('floppy', 'floppy:trying')").all()) { const s = parse(r.sig); if (s) before.set(r.key, [...(before.get(r.key) || []), s]); }
    // (no status: played in the last two weeks is in progress, as Floppy itself has it for what it imports)
    const recent = dayKey(Date.now() - 14 * 86400_000);
    const seen = new Set(); const rows = []; const games = libraryGames(db);
    // (a copy IGDB doesn't know is found there by its title, where it would overwrite the one IGDB does know)
    const matched = new Set(games.filter((g) => g.igdb_id).map((g) => normalizeTitle(g.title)));
    const titles = new Set(games.map((g) => normalizeTitle(g.title)));
    for (const g of games) {
      const title = normalizeTitle(g.title);
      const which = g.igdb_id ? `igdb:${g.igdb_id}` : title || g.title;
      if (seen.has(which) || (!g.igdb_id && title && matched.has(title))) continue; // (two copies in the library: Floppy holds a game once)
      seen.add(which);
      const says = { status: STATUS[g.status] || (g.last_by && g.last_by >= recent ? 'In progress' : 'Paused'), minutes: g.minutes, score: g.rating, start_date: g.started, end_date: g.finished };
      const name = names.of(g.id);
      const sent = (before.get(String(g.id)) || []).filter((b) => b.of === name); // (a deleted game's number is used again)
      // (what it was called before, unless that is another game of yours now)
      const earlier = sent.filter((b) => b.title && !titles.has(normalizeTitle(b.title))).map(({ title: t }) => ({ title: t }));
      rows.push({ key: String(g.id), sig: JSON.stringify({ of: name, title: g.title, ...says }), title: g.title, game: { ...g, name }, says, before: sent, earlier });
    }
    return { rows };
  },

  batch: 50,
  async send(rows, { config, fetch, memo = new Map() }) {
    const ask = client(config, fetch);
    if (!memo.has('find')) memo.set('find', matcher(await library(ask)));
    const find = memo.get('find'); const done = []; let failed = null;
    for (const r of rows) {
      try {
        await one(ask, r, find(r.game) || r.earlier.map(find).find((x) => x?.[0].item.source === 'manual')); done.push(r.key);
      } catch (err) {
        // (one game Floppy can't look up on IGDB is no reason to hold back the others)
        if (!err.lookup) { if (!done.length) throw err; return done; }
        failed = err;
      }
    }
    if (failed && !done.length) throw failed;
    return done;
  },
  async test({ config, fetch }) {
    const { data } = await client(config, fetch)('GET', '/media/game/?limit=1');
    if (!Array.isArray(data?.results) || !Number.isInteger(data.pagination?.total)) throw unknown();
    const n = data.pagination.total;
    return `Floppy answered. It has ${n} ${n === 1 ? 'game' : 'games'}.`;
  },
};

async function one(ask, { game: g, says, before }, there) {
  if (there) {
    const ours = there.find((e) => isOurs(e.source));
    if (!ours && there.length > 1) return;
    const e = ours || there[0]; const body = changes(e, says, before, !!ours);
    if (body) await ask('PATCH', `/media/game/${e.item.source}/${encodeURIComponent(e.item.media_id)}/history/${e.consumption_id}/`, body);
    return;
  }
  const body = {
    ...(g.igdb_id ? { source: 'igdb', media_id: String(g.igdb_id) } : { source: 'manual', title: g.title.slice(0, LONG), ...(g.cover ? { image_url: g.cover } : {}) }),
    status: says.status, progress: spell(says.minutes), entry_source: SOURCE,
    ...(says.score !== null ? { score: says.score } : {}), ...(says.end_date ? { end_date: says.end_date } : {}),
    // (without this it works a start out from the end and the hours)
    ...(says.start_date ? { start_date: says.start_date } : { start_date_cleared: '1' }),
  };
  // (sent again after a lost answer, the same key gets the first answer back and adds nothing)
  const key = `vestigo-${g.name}-${createHash('sha256').update(JSON.stringify(body)).digest('hex').slice(0, 24)}`;
  const { status, data } = await ask('POST', '/media/game/', body, { also: g.igdb_id ? [500, 502] : [], headers: { 'Idempotency-Key': key } });
  if (status >= 500) throw Object.assign(new ReportError('Floppy could not look a game up on IGDB. Check that IGDB works in Floppy'), { lookup: true });
  if (!Number.isInteger(data?.consumption_id)) throw unknown();
}
