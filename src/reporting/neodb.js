// NeoDB (github.com/neodb-social/neodb), the open review site you can run yourself: your status and
// rating of each game, as a mark on its shelf.
//
//  - NeoDB finds a game by its IGDB or Steam page. One it has not met yet is fetched in the
//    background there, so its mark follows on a later send. It looks up one at a time, 15 seconds
//    apart for everybody on the server together, and answers 429 in between: such a game waits its
//    turn, and holds up none that NeoDB already has.
//  - A mark is written whole: what you wrote there, its tags, who sees it and its day are read first
//    and sent back as they were. A new mark is only for you, and nothing is posted for others.
import { ReportError, address, each, request } from './common.js';
import { libraryGames } from './library.js';

const SHELF = { wishlist: 'wishlist', backlog: 'wishlist', playing: 'progress', paused: 'progress', beaten: 'complete', completed: 'complete', dropped: 'dropped' };
const ONLY_YOU = 2;
/** The item's id at the end of the address NeoDB answers with. That address itself is never followed. */
const itemId = (url) => /\/([A-Za-z0-9]{16,30})\/?$/.exec(String(url || ''))?.[1] ?? null;
const noon = (day) => { const [y, m, d] = day.split('-').map(Number); return new Date(y, m - 1, d, 12).toISOString(); };

// games NeoDB is still looking up, and when to ask again: soon at first, then once a day
// (turn: it was told to wait its turn, so it is known to be new there)
const looking = new Map();
const MIN = 60_000;
const TURN = 20_000;  // between two turns
const MISSES = 5;     // turns lost to others in a row, before it is left to the next ordinary send
let missed = 0;

/** Did the last send carry a rating? One taken back since goes; one only NeoDB ever had stays. */
const rated = (was) => { try { return !!JSON.parse(was)[1]; } catch { return false; } };

function client(config, fetch) {
  return (method, path, { body, also } = {}) => request(`${config.url}/api${path}`, { name: 'NeoDB', method, body, also, fetch, timeout: 30_000, headers: { Authorization: `Bearer ${config.token}` } });
}

export const neodb = {
  id: 'neodb',
  label: 'NeoDB',
  about: 'Your NeoDB shelves follow your games: what you wish for, play, finished and dropped, with your rating.',
  site: 'https://neodb.net',
  onPhone: true,
  fields: [
    { key: 'url', label: 'Your NeoDB server', placeholder: 'https://neodb.social', help: 'The site you sign in to.' },
    { key: 'token', label: 'Personal token', secret: true, placeholder: '', help: 'On that site, open your account settings and choose Create personal token. Choose the one that can write.' },
  ],
  notes: [
    'New marks are only visible to you. Change that in NeoDB, game by game, and it stays that way.',
    'Your comments and tags in NeoDB are kept. The shelf and rating follow Vestigo.',
    'Your backlog and wishlist both go on the wishlist shelf. NeoDB has no place for hours.',
    'A game NeoDB has never seen is looked up there first, so it can take a second send to arrive.',
  ],

  check: (config) => ({ url: address(config.url, 'https://neodb.social'), token: String(config.token || '').replace(/^Bearer\s+/i, '') }),
  where: (config) => new URL(config.url).host,

  rows({ db }) {
    const rows = []; let unmatched = 0;
    for (const g of libraryGames(db)) {
      if (!SHELF[g.status]) continue;
      const link = /^https:\/\/www\.igdb\.com\/games\/[\w-]+$/.test(g.igdb_url || '') ? g.igdb_url : g.steam_id ? `https://store.steampowered.com/app/${g.steam_id}` : null;
      if (!link) { unmatched++; continue; }
      rows.push({ key: String(g.id), sig: JSON.stringify([SHELF[g.status], g.rating, g.finished, link]), title: g.title, link, shelf: SHELF[g.status], rating: g.rating, finished: g.finished });
    }
    return { rows, unmatched };
  },

  batch: 10,
  async send(rows, { config, fetch, memo = new Map() }) {
    const ask = client(config, fetch);
    const later = () => { if (missed < MISSES) memo.set('again', TURN); return false; };
    return each(rows, async (r) => {
      const spot = `${config.url} ${r.link}`; const wait = looking.get(spot);
      if (wait?.turn && memo.has('turn taken')) return later();
      if (wait && Date.now() < wait.at) return false;
      const at = await ask('GET', `/catalog/fetch?url=${encodeURIComponent(r.link)}`, { also: [302, 404, 422, 429] });
      if (at.status === 429) {
        if (!memo.has('turn taken')) missed++;
        memo.set('turn taken', true);
        looking.set(spot, { gap: wait?.gap, at: 0, turn: true });
        return later();
      }
      if (at.status === 202) { missed = 0; memo.set('turn taken', true); }
      const id = at.status === 302 ? itemId(at.data?.url) : null;
      if (!id) { // (202: NeoDB is looking it up; 404 and 422: it can't, this time)
        const gap = Math.min(1440, (wait?.gap || 0.25) * 4);
        looking.set(spot, { gap, at: Date.now() + gap * MIN });
        return false;
      }
      looking.delete(spot);
      const had = await ask('GET', `/me/shelf/item/${id}`, { also: [302, 404] });
      const mark = had.status === 404 ? null : had.data;
      // (a mark is written whole, so one that can't be read waits: your comment is in it)
      if (had.status !== 404 && (typeof mark?.shelf_type !== 'string' || !Number.isInteger(mark.visibility))) return false;
      const same = mark?.shelf_type === r.shelf;
      const when = same ? mark.created_time : r.shelf === 'complete' && r.finished ? noon(r.finished) : null;
      const sent = await ask('POST', `/me/shelf/item/${id}`, { also: [307], body: {
        shelf_type: r.shelf, visibility: mark?.visibility ?? ONLY_YOU, comment_text: mark?.comment_text || '', tags: mark?.tags || [],
        rating_grade: r.rating ? Math.min(10, Math.max(1, Math.round(r.rating))) : rated(r.was) ? 0 : mark?.rating_grade || 0,
        ...(when ? { created_time: when } : {}), post_to_fediverse: false,
      } });
      return sent.status !== 307;
    });
  },
  async test({ config, fetch }) {
    const me = await client(config, fetch)('GET', '/me');
    if (!me?.username && !me?.display_name) throw new ReportError('That address answered, but not as NeoDB does');
    // an empty mark for no game: NeoDB refuses it, but only after it has checked that the token may write
    const { status } = await client(config, fetch)('POST', `/me/shelf/item/${'0'.repeat(22)}`, { body: {}, also: [400, 401, 403, 404, 422] });
    if (status === 401 || status === 403) throw new ReportError('That token can only read. Create a personal token that can write', { field: 'token' });
    return 'NeoDB answered, and knows you.';
  },
};
