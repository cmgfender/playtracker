// Savepoint (github.com/josephcy95/savepoint), a game journal on a server of your own, through its REST API.
//
//  - Its journal is for your own words, so little is sent: the game, its status and rating, and your hours
//    as one play period a year (and one without a date, for hours whose day is not known).
//  - A status or rating is only changed while it is empty or still what Vestigo last sent: one you set there stays.
//  - Vestigo's periods carry a note that says so, and only those are changed. A game whose periods you
//    wrote yourself gets none, because the hours would count twice.
import { ReportError, address, each, request } from './common.js';
import { gameNames, libraryGames } from './library.js';
import { normalizeTitle } from '../services/titles.js';

const STATUS = { playing: 'playing', beaten: 'finished', completed: 'finished', paused: 'on_hold', dropped: 'dropped', backlog: 'want_to_play', wishlist: 'want_to_play' };
export const NOTE = 'From Vestigo';
const PAGE = 1000;
const unknown = () => new ReportError('Savepoint gave an answer Vestigo does not know');
const LONG = 300; // (the longest title it takes)
const parse = (sig) => { try { return JSON.parse(sig); } catch { return null; } };
/** Two games that IGDB tells apart are never one, whatever they are called. */
const differ = (a, b) => !!(a && b && a !== b);

function client(config, fetch) {
  return async function ask(method, path, body, also = []) {
    const { status, data } = await request(`${config.url}/api${path}`, { name: 'Savepoint', method, body, fetch, also: [400, 401, 404, 409], headers: config.token ? { Authorization: `Bearer ${config.token}` } : {} });
    if (status === 401) throw new ReportError(config.token ? 'Savepoint turned down the API token' : 'This Savepoint asks for an API token', { field: 'token' });
    if (status === 404 && typeof data?.error !== 'string') throw new ReportError('Savepoint was not found at that address', { field: 'url' });
    if (status >= 400 && !also.includes(status)) throw new ReportError(`Savepoint did not accept that${typeof data?.error === 'string' ? `: ${data.error.slice(0, 200).replace(/[.\s]+$/, '')}` : ''}`);
    return { status, data };
  };
}

/** Every game there, once a send. */
async function library(ask) {
  const all = [];
  for (;;) {
    const { data } = await ask('GET', `/games?limit=${PAGE}&offset=${all.length}`);
    if (!Array.isArray(data?.games) || !Number.isInteger(data.total) || data.games.some((g) => !Number.isInteger(g?.id) || !Array.isArray(g.periods))) throw unknown();
    all.push(...data.games);
    if (all.length >= data.total) return all;
    if (!data.games.length) throw unknown();
  }
}
function matcher(all) {
  const byIgdb = new Map(all.filter((g) => g.igdb_id).map((g) => [g.igdb_id, g]));
  const byTitle = new Map();
  for (const g of all) for (const t of [g.title, ...(Array.isArray(g.alt_titles) ? g.alt_titles : [])]) { const k = normalizeTitle(String(t)); if (k && !byTitle.has(k)) byTitle.set(k, []); if (k) byTitle.get(k).push(g); }
  return (g) => byIgdb.get(g.igdb_id) || (byTitle.get(normalizeTitle(g.title.slice(0, LONG))) || []).find((x) => !differ(x.igdb_id, g.igdb_id)) || null;
}

const same = (a, b) => ['start_year', 'start_month', 'end_year', 'end_month', 'hours'].every((k) => (a[k] ?? null) === (b[k] ?? null));
/** Makes Vestigo's own periods of a game there what they should be. */
async function periods(ask, there, wanted) {
  const ours = there.periods.filter((p) => p?.note === NOTE);
  // (hours you wrote yourself are the game's hours there)
  const want = there.periods.some((p) => p?.note !== NOTE && p?.hours > 0) ? [] : wanted;
  const left = new Map(ours.map((p) => [p.start_year ?? null, p]));
  for (const p of want) {
    const has = left.get(p.start_year ?? null);
    left.delete(p.start_year ?? null);
    if (!has) await ask('POST', `/games/${there.id}/periods`, p);
    else if (!same(has, p)) await ask('PATCH', `/periods/${has.id}`, p);
  }
  for (const p of ours) if (!want.some((w) => (w.start_year ?? null) === (p.start_year ?? null)) || left.get(p.start_year ?? null) === p) await ask('DELETE', `/periods/${p.id}`, undefined, [404]);
}

export const savepoint = {
  id: 'savepoint',
  label: 'Savepoint',
  about: 'Your own Savepoint journal gets your games with their status, rating and hours for each year. What you write there is left alone.',
  site: 'https://github.com/josephcy95/savepoint',
  onPhone: true,
  fields: [
    { key: 'url', label: 'Your Savepoint address', placeholder: 'http://192.168.1.20:8787' },
    { key: 'token', label: 'API token', secret: true, optional: true, placeholder: '', help: 'The API_TOKEN you set for Savepoint. Leave it empty if you set none.' },
  ],
  notes: [
    'Your hours go as one play period for each year, marked “From Vestigo”. Hours whose day is not known go in one without a year.',
    'A status or rating you set in Savepoint stays. The others follow Vestigo.',
    'A game whose hours you already wrote in Savepoint keeps those, and gets none from Vestigo.',
    'Ratings are out of 5 there, in half stars.',
    'A game removed from Vestigo stays in Savepoint.',
    'If you use Vestigo on your phone and on a server, turn this on in only one of them.',
    'To bring your Savepoint games into Vestigo, export them there and choose the file under Settings › Import.',
  ],

  check: (config) => ({ url: address(config.url).replace(/\/api$/, ''), token: String(config.token || '').trim().replace(/^Bearer\s+/i, '') }),
  where: (config) => new URL(config.url).host,

  rows({ db, settings }) {
    const names = gameNames({ db, settings });
    const years = new Map();
    for (const r of db.prepare(`SELECT game_id, substr(day, 1, 4) y, MIN(day) a, MAX(day) b, SUM(minutes) m FROM play_days
      WHERE excluded = 0 AND estimated = 0 GROUP BY game_id, y ORDER BY y`).all()) {
      if (!years.has(r.game_id)) years.set(r.game_id, []);
      years.get(r.game_id).push(r);
    }
    // (what was sent, or may have been when no answer came: a value there that is one of these is ours to change)
    const before = new Map();
    for (const r of db.prepare("SELECT key, sig FROM reports_sent WHERE target IN ('savepoint', 'savepoint:trying')").all()) { const s = parse(r.sig); if (s) before.set(r.key, [...(before.get(r.key) || []), s]); }
    const seen = new Set(); const rows = []; const games = libraryGames(db);
    // (a copy IGDB doesn't know is found there by its title, where it would overwrite the one IGDB does know)
    const matched = new Set(games.filter((g) => g.igdb_id).map((g) => normalizeTitle(g.title)));
    const titles = new Set(games.map((g) => normalizeTitle(g.title))); const ids = new Set(games.map((g) => g.igdb_id));
    for (const g of games) {
      const title = normalizeTitle(g.title);
      const name = g.igdb_id ? `igdb:${g.igdb_id}` : title || g.title;
      if (seen.has(name) || (!g.igdb_id && title && matched.has(title))) continue; // (two copies in the library: Savepoint holds a game once)
      seen.add(name);
      const list = []; let known = 0;
      for (const y of years.get(g.id) || []) {
        const hours = +(y.m / 60).toFixed(1); known += y.m;
        if (hours > 0) list.push({ start_year: +y.y, start_month: +y.a.slice(5, 7), end_year: +y.y, end_month: +y.b.slice(5, 7), hours, note: NOTE });
      }
      const undated = +((g.minutes - known) / 60).toFixed(1);
      if (undated > 0) list.unshift({ hours: undated, note: NOTE });
      const says = { of: names.of(g.id), title: g.title.slice(0, LONG), igdb_id: g.igdb_id, status: STATUS[g.status] || null, rating: g.rating ? Math.max(1, Math.round(g.rating)) / 2 : null, periods: list };
      const sent = (before.get(String(g.id)) || []).filter((b) => b.of === says.of); // (a deleted game's number is used again)
      // (what it was called and matched to before, unless that is another game of yours now)
      const earlier = sent.filter((b) => b.title && (b.igdb_id ? !ids.has(b.igdb_id) : !titles.has(normalizeTitle(b.title))));
      rows.push({ key: String(g.id), sig: JSON.stringify(says), title: g.title, game: g, says, before: sent, earlier });
    }
    return { rows };
  },

  batch: 100,
  async send(rows, { config, fetch, memo = new Map() }) {
    const ask = client(config, fetch);
    if (!memo.has('find')) memo.set('find', matcher(await library(ask)));
    const find = memo.get('find');
    return each(rows, async (r) => {
      const { game: g, says } = r;
      let there = find(g) || r.earlier.map(find).find(Boolean); // (renamed or matched again here: still the same game there)
      if (!there) {
        const body = { title: g.title.slice(0, LONG), ...(says.status ? { status: says.status } : {}), ...(says.rating ? { rating: says.rating } : {}), genres: g.genres.slice(0, 30).map((x) => x.slice(0, 60)),
          ...(g.developers[0] ? { developer: g.developers.join(', ').slice(0, 200) } : {}), ...(g.released >= 1950 ? { release_year: g.released } : {}), ...(g.cover ? { cover_url: g.cover } : {}), ...(g.igdb_id ? { igdb_id: g.igdb_id } : {}), periods: says.periods };
        // (autofill off: Savepoint would look every game up first)
        let { status, data } = await ask('POST', '/games?autofill=0', body, [409]);
        if (status === 409) {
          const id = data?.details?.[0]?.id;
          if (!Number.isInteger(id)) throw unknown();
          const found = (await ask('GET', `/games/${id}`)).data;
          if (!Array.isArray(found?.periods)) throw unknown();
          if (differ(found.igdb_id, g.igdb_id)) ({ status, data } = await ask('POST', '/games?autofill=0&allow_duplicate=1', body)); else there = found;
        }
        if (!there) { if (!Number.isInteger(data?.game?.id)) throw unknown(); return; }
      }
      const change = {};
      if (there.title !== says.title && r.before.some((b) => b.title === there.title)) change.title = says.title;
      if ((there.igdb_id ?? null) !== says.igdb_id && r.before.some((b) => b.igdb_id && b.igdb_id === there.igdb_id)) Object.assign(change, { igdb_id: says.igdb_id, ...(g.cover ? { cover_url: g.cover } : {}) });
      for (const k of ['status', 'rating']) {
        const now = there[k] ?? null;
        if (now !== says[k] && says[k] !== null && (now === null || r.before.some((b) => b[k] === now))) change[k] = says[k];
        else if (k === 'rating' && says[k] === null && now !== null && r.before.some((b) => b[k] === now)) change[k] = null;
      }
      if (Object.keys(change).length) await ask('PATCH', `/games/${there.id}`, change);
      await periods(ask, there, says.periods);
    });
  },
  async test({ config, fetch }) {
    const { data } = await client(config, fetch)('GET', '/games?limit=1');
    if (!Array.isArray(data?.games)) throw unknown();
    return `Savepoint answered. It has ${data.total} ${data.total === 1 ? 'game' : 'games'}.`;
  },
};
