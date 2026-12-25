// Baserow (baserow.io, or a server of your own): a table of yours filled with your games.
//
//  - A database token can fill a table but not make one or add columns to it. So you make the table, and
//    Vestigo fills each of its columns it finds there by name, whatever kind of column that is, within reason.
//  - A game's row is found by its Vestigo ID, as in Grist and Airtable: a send cut off halfway is safe to
//    repeat, and a row of another Vestigo library is left to it.
//  - Columns with other names are left alone.
import { ReportError, address, each, request } from './common.js';
import { gameNames, libraryGames, pairUp } from './library.js';

const ID = 'Vestigo ID';
const STATUS = { playing: 'Playing', backlog: 'Backlog', paused: 'Paused', beaten: 'Beaten', completed: 'Completed', dropped: 'Dropped', wishlist: 'Wishlist' };
const PAGE = 200; // rows in one answer, and in one change: its limits
const titleOf = (g) => g.title.replace(/\s+/g, ' ').trim().slice(0, 1000);
const values = (g) => ({
  Name: titleOf(g), Status: STATUS[g.status] || null, Hours: g.hours, Rating: g.rating,
  Platforms: g.platforms.join(', '), Genres: g.genres.join(', '), Developers: g.developers.join(', '), Released: g.released,
  Started: g.started, Finished: g.finished, 'Last played': g.last_played, [ID]: g.name,
});
const NAMES = Object.keys(values({ title: '', platforms: [], genres: [], developers: [] }));
const NUMBERS = new Set(['Hours', 'Rating', 'Released']);
const DATES = new Set(['Started', 'Finished', 'Last played']);
const unknown = () => new ReportError('Baserow gave an answer Vestigo does not know');
const parts = (list) => Array.from({ length: Math.ceil(list.length / PAGE) }, (_, i) => list.slice(i * PAGE, i * PAGE + PAGE));
const reason = (data) => {
  const first = (d) => (d && typeof d === 'object' ? first(Object.values(d)[0]) : d);
  const say = data?.error === 'ERROR_REQUEST_BODY_VALIDATION' ? first(Object.values(data.detail || {})[0]) : data?.detail;
  return typeof say === 'string' ? say.slice(0, 200).replace(/[.\s]+$/, '') : '';
};

/** How a value goes into a column of this kind; null for one it can't hold. */
export function filler(name, f) {
  if (f?.read_only) return null;
  if (f?.type === 'text' || f?.type === 'long_text') return (v) => (v == null ? '' : String(v));
  if (f?.type === 'number' && NUMBERS.has(name)) return (v) => (v == null ? null : String(+Number(v).toFixed(f.number_decimal_places || 0)));
  if (f?.type === 'date' && DATES.has(name)) return (v) => (v == null ? null : f.date_include_time ? `${v}T12:00:00Z` : v);
  if (f?.type === 'single_select' && name === 'Status') {
    const options = new Map((Array.isArray(f.select_options) ? f.select_options : []).map((o) => [String(o?.value).trim().toLowerCase(), o?.id]));
    return (v) => options.get(String(v).toLowerCase()) ?? null;
  }
  return null;
}

function client(config, fetch) {
  return async function ask(method, path, body, also = []) {
    const { status, data } = await request(`${config.api}/api/database${path}`, { name: 'Baserow', method, body, fetch, also: [400, 401, 403, 404], headers: { Authorization: `Token ${config.token}` } });
    if (status === 401 && /PERMISSION|LINKED/.test(data?.error)) throw new ReportError('Baserow does not let that token use the table. Give it the create, read and update permissions for it', { field: 'token' });
    if (status === 401 || status === 403) throw new ReportError('Baserow turned down the database token', { field: 'token' });
    if (status === 404) throw new ReportError(typeof data?.error === 'string' ? 'Baserow has no table at that link' : 'Baserow was not found at that address', { field: 'link' });
    if (status === 400 && data?.error === 'ERROR_USER_NOT_IN_GROUP') throw new ReportError('That token belongs to another Baserow workspace than the table', { field: 'token' });
    if (status === 400 && !also.includes(400)) throw new ReportError(`Baserow did not accept that${reason(data) ? `: ${reason(data)}` : ''}`);
    return { status, data };
  };
}

/** The columns there that Vestigo fills: { name: how a value goes in }. */
async function columns(ask, config) {
  const { data } = await ask('GET', `/fields/table/${config.table}/`);
  if (!Array.isArray(data)) throw unknown();
  const cols = {};
  for (const f of data) if (NAMES.includes(f?.name)) { const fill = filler(f.name, f); if (fill) cols[f.name] = fill; }
  for (const name of ['Name', ID]) if (!cols[name]) throw new ReportError(`The table needs a text column called “${name}”`, { field: 'link' });
  return cols;
}

export const baserow = {
  id: 'baserow',
  label: 'Baserow',
  about: 'A table of your games in Baserow, on baserow.io or a server of your own: status, hours, rating, dates, platforms and genres, kept up to date.',
  site: 'https://baserow.io',
  onPhone: true,
  fields: [
    { key: 'link', label: 'Link to a table', placeholder: 'https://baserow.io/database/123/table/456', help: 'Make a table with two text columns called Name and Vestigo ID, open it in a browser and copy its address.' },
    { key: 'token', label: 'Database token', secret: true, placeholder: '', help: 'In Baserow, open My settings › Database tokens and create one that can create, read and update rows in that database.' },
  ],
  notes: [
    `Add any of these columns too, and they are filled in: ${NAMES.filter((n) => n !== 'Name' && n !== ID).join(', ')}.`,
    'They can be text columns, or number and date columns where that fits. Status can be a single select with the options Playing, Backlog, Paused, Beaten, Completed, Dropped and Wishlist.',
    'The columns Vestigo fills follow Vestigo, so change those here. Other columns are left alone.',
    'A game removed from Vestigo stays in Baserow.',
    'baserow.io’s free plan has a limit on rows. Games past it are refused.',
  ],

  check(config) {
    const typed = String(config.link || '').trim();
    const whole = address(typed ? typed.replace(/[?#].*$/, '') : typed); // (says what is wrong with the address itself)
    const u = new URL(whole);
    const table = /^(.*)\/database\/\d+\/table\/(\d+)(?:\/|$)/.exec(u.pathname);
    if (!table) throw new ReportError('That is not a link to a Baserow table. It has /table/ and a number in it', { status: 400, field: 'link' });
    // (baserow.io answers its API at a name of its own)
    return { link: whole, api: /^(?:www\.)?baserow\.io$/i.test(u.host) ? 'https://api.baserow.io' : u.origin + table[1], table: table[2], token: String(config.token || '').trim().replace(/^(?:Token|Bearer)\s+/i, '') };
  },
  where: (config) => `${new URL(config.link).host}, table ${config.table}`,

  rows({ db, settings }) {
    const names = gameNames({ db, settings });
    return { rows: libraryGames(db).map((g) => { const game = { ...g, name: names.of(g.id) }; return { key: String(g.id), sig: JSON.stringify(values(game)), title: g.title, game, names }; }) };
  },

  batch: 1000,
  async send(rows, { config, fetch }) {
    const ask = client(config, fetch);
    const cols = await columns(ask, config);
    const path = `/rows/table/${config.table}`;
    const found = [];
    for (let page = 1; ; page++) {
      const { data } = await ask('GET', `${path}/?${new URLSearchParams({ user_field_names: 'true', size: String(PAGE), page: String(page), include: `Name,${ID}` })}`);
      if (!Array.isArray(data?.results) || !Number.isInteger(data.count)) throw unknown();
      found.push(...data.results);
      if (!data.next) break;
      if (!data.results.length) throw unknown();
    }
    const { done, update, create } = pairUp(rows, found.map((p) => ({ id: p?.id, name: p?.[ID], called: p?.Name })), titleOf);
    const item = ({ row, r }) => { const v = values(r.game); return { ...(row != null ? { id: row } : {}), ...Object.fromEntries(Object.entries(cols).map(([n, fill]) => [n, fill(v[n])])) }; };
    let no = null;
    await each([...parts(update).map((list) => ({ key: 'PATCH', list })), ...parts(create).map((list) => ({ key: 'POST', list }))], async ({ key: method, list }) => {
      const { status, data } = await ask(method, `${path}/batch/?user_field_names=true`, { items: list.map(item) }, [400]);
      if (status === 400) { no = reason(data); return false; } // (a part it won't take holds up no others)
      if (!Array.isArray(data?.items)) throw unknown();
      done.push(...list.map(({ r }) => r.key));
      return true;
    }).catch((err) => { if (!done.length) throw err; });
    if (no != null && !done.length) throw new ReportError(`Baserow did not accept these games${no ? `: ${no}` : ''}`);
    return done;
  },
  async test({ config, fetch }) {
    const cols = await columns(client(config, fetch), config);
    const extra = Object.keys(cols).filter((n) => n !== 'Name' && n !== ID);
    return `Baserow answered. ${extra.length ? `Besides the names, it fills in ${extra.join(', ')}.` : 'Only the names are filled in, until the table has more columns for it.'}`;
  },
};
