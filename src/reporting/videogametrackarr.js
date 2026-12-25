// VideoGameTrackarr (github.com/wwwescape/VideoGameTrackarr), the self-hosted game collection: the games
// you have on one platform, through its Connectors lab. It keeps no hours.
//
//  - A connector there stands for one platform, so you pick which of yours goes to it.
//  - It gives no key to copy. Save & test asks for a code, you approve it there, and the next Save & test
//    fetches the token. It is handed over once and kept in memory only until it is saved.
//  - Games are only ever added: a list that came up short here must not empty a shelf there.
import { ReportError, address, request } from './common.js';
import { gameNames } from './library.js';

const PLATFORMS = [['steam', 'Steam'], ['xbox', 'Xbox'], ['psn', 'PlayStation'], ['nintendo', 'Nintendo'], ['retroachievements', 'RetroAchievements'], ['epic', 'Epic'], ['gog', 'GOG'], ['battlenet', 'Battle.net']];
const asked = new Map();   // place -> { poll, code, until }
const granted = new Map(); // place -> the token a code brought
const placeOf = (config) => `${config.url} ${config.slug}`;
const unknown = () => new ReportError('That address answered, but not as VideoGameTrackarr does', { field: 'url' });

const ask = async (config, path, body, fetch) => {
  const { status, data } = await request(`${config.url}/api/connect/${config.slug}${path}`, { name: 'VideoGameTrackarr', fetch, body, timeout: 60_000, also: [401, 404, 422], headers: config.token ? { Authorization: `Bearer ${config.token}` } : {} });
  if (status === 401) throw new ReportError('VideoGameTrackarr no longer knows Vestigo. Press Save & test to pair again', { field: 'token', status: 401 });
  if (status === 404) throw new ReportError('VideoGameTrackarr has no connector with that name in use. Turn on the Connectors lab there, and the connector itself', { field: 'slug' });
  if (status === 422) throw new ReportError('VideoGameTrackarr did not accept that');
  if (!data || typeof data !== 'object') throw unknown();
  return data;
};

/** Gets the token of a code that was approved, or asks for a code and says what to do with it. */
async function pair(config, fetch) {
  const place = placeOf(config);
  const had = asked.get(place);
  if (had) {
    const { status, token } = await ask(config, '/pair/poll', { pollToken: had.poll }, fetch);
    if (status === 'approved' && typeof token === 'string' && token) { asked.delete(place); granted.set(place, token); return token; }
    if (status === 'pending') throw new ReportError(`The code ${had.code} is not approved yet. Open ${config.url}/connectors/approve, approve it, and press Save & test again`, { status: 400, field: 'token' });
    asked.delete(place); // (expired, or its token was lost on the way: a new code)
  }
  const { code, pollToken } = await ask(config, '/pair', { deviceName: 'Vestigo' }, fetch);
  if (!/^[A-Z0-9-]{4,20}$/.test(code || '') || typeof pollToken !== 'string') throw unknown();
  asked.set(place, { poll: pollToken, code });
  throw new ReportError(`Now approve the code ${code} at ${config.url}/connectors/approve, within ten minutes. Then press Save & test again`, { status: 400, field: 'token' });
}

export const videogametrackarr = {
  id: 'videogametrackarr',
  label: 'VideoGameTrackarr',
  about: 'Your own VideoGameTrackarr server gets the games you have on one platform. It keeps no hours.',
  site: 'https://github.com/wwwescape/VideoGameTrackarr',
  onPhone: false, // (it also plays ROMs, which App Review could ask about)
  pairs: true,
  fields: [
    { key: 'url', label: 'Your VideoGameTrackarr address', placeholder: 'http://192.168.1.20:8000', help: 'The address you open it at.' },
    { key: 'slug', label: 'Connector', placeholder: 'vestigo-steam', help: 'In VideoGameTrackarr, turn on the Connectors lab and add a connector for the platform. This is its short name, the one with dashes.' },
    { key: 'platform', label: 'Which games', optional: true, options: PLATFORMS, help: 'Pick the platform the connector is for.' },
    { key: 'token', label: 'Device token', secret: true, optional: true, placeholder: '', help: 'Leave this empty. Vestigo shows a code to approve, and gets the token itself.' },
  ],
  notes: [
    'A connector is for one platform, so one of yours is sent. It is the same as adding each game there by hand.',
    'Every game in your account counts as yours, also one from a subscription such as Game Pass or PlayStation Plus.',
    'Games are only added. One you remove from Vestigo stays there.',
    'Hidden games and your wishlist are not sent.',
  ],

  check(config) {
    const slug = String(config.slug || '').trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9-]{1,59}$/.test(slug)) throw new ReportError('A connector’s short name has only letters, numbers and dashes, such as vestigo-steam', { status: 400, field: 'slug' });
    const platform = config.platform || PLATFORMS[0][0];
    if (!PLATFORMS.some(([id]) => id === platform)) throw new ReportError('Pick one of the platforms', { status: 400, field: 'platform' });
    const c = { url: address(config.url), slug, platform };
    return { ...c, token: granted.get(placeOf(c)) || String(config.token || '').trim() };
  },
  where: (config) => `${new URL(config.url).host}, ${PLATFORMS.find(([id]) => id === config.platform)?.[1]} games`,

  rows({ db, settings, config }) {
    const names = gameNames({ db, settings });
    const games = db.prepare(`SELECT g.id, g.title, MIN(m.igdb_id) igdb FROM games g JOIN entries e ON e.game_id = g.id LEFT JOIN game_meta m ON m.game_id = g.id
      WHERE g.hidden = 0 AND g.status <> 'wishlist' AND e.excluded = 0 AND e.platform = ? AND e.ext_id NOT LIKE 'assumed:%' GROUP BY g.id ORDER BY g.title COLLATE NOCASE, g.id`).all(config.platform);
    return { rows: games.map((g) => ({ key: names.of(g.id), sig: JSON.stringify([g.title, g.igdb || null]), title: g.title, igdb: g.igdb || null })) };
  },

  batch: 200,
  async send(rows, { config, fetch }) {
    if (!config.token) throw new ReportError('Pair with VideoGameTrackarr first: press Save & test');
    const r = await ask(config, '/sync', { complete: false, games: rows.map((g) => ({ id: g.key, name: g.title.trim().slice(0, 500) || 'Untitled game', ...(g.igdb ? { igdbId: g.igdb } : {}) })) }, fetch);
    if (!Number.isInteger(r.added) || !Number.isInteger(r.existing)) throw unknown();
    const no = new Set(Array.isArray(r.unknown) ? r.unknown : []);
    return rows.map((g) => (no.has(g.key) ? { key: g.key, passed: true } : g.key));
  },
  async test({ config, fetch }) {
    // (a list of nothing changes nothing there, and says whether the token works)
    const hello = (token) => ask({ ...config, token }, '/sync', { complete: false, games: [] }, fetch);
    let r = null;
    // (a token taken back there: it asks for a new code)
    if (config.token) try { r = await hello(config.token); } catch (err) { if (err.status !== 401) throw err; granted.delete(placeOf(config)); }
    r ??= await hello(await pair({ ...config, token: '' }, fetch));
    if (!Number.isInteger(r.added)) throw unknown();
    return 'VideoGameTrackarr answered. Your games can be sent.';
  },
};
