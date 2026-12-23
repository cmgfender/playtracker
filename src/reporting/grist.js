// Grist (getgrist.com, or a server of your own): a table of your games in a document of yours, through
// Grist's REST API.
//
//  - The table is made in that document the first time, and found there by its ID afterwards.
//  - A game's row is found by its Vestigo ID, as in Notion and Airtable: a send cut off halfway is safe to
//    repeat, and a row of another Vestigo library is left to it.
//  - Columns you add are left alone. One of ours that you delete is no longer filled in.
import { ReportError, address, each, request } from './common.js';
import { gameNames, libraryGames, pairUp } from './library.js';

const TABLE = 'Vestigo_games';
const ID = 'Vestigo_ID';
const STATUS = { playing: 'Playing', backlog: 'Backlog', paused: 'Paused', beaten: 'Beaten', completed: 'Completed', dropped: 'Dropped', wishlist: 'Wishlist' };
/** Its ID, what it is called, and the kinds that can hold it (the first one when it is made here). */
const COLUMNS = {
  Name: ['Name', 'Text'],
  Status: ['Status', 'Choice', 'Text'],
  Hours: ['Hours', 'Numeric'], Rating: ['Rating', 'Numeric'],
  Platforms: ['Platforms', 'Text'], Genres: ['Genres', 'Text'], Developers: ['Developers', 'Text'],
  Released: ['Released', 'Int', 'Numeric'],
  Started: ['Started', 'Date'], Finished: ['Finished', 'Date'], Last_played: ['Last played', 'Date'],
  [ID]: ['Vestigo ID', 'Text'],
};
const day = (d) => (d ? Date.parse(`${d}T00:00:00Z`) / 1000 : null);
const titleOf = (g) => g.title.replace(/\s+/g, ' ').trim().slice(0, 1000);
const values = (g) => ({
  Name: titleOf(g), Status: STATUS[g.status] || '', Hours: g.hours, Rating: g.rating,
  Platforms: g.platforms.join(', '), Genres: g.genres.join(', '), Developers: g.developers.join(', '), Released: g.released,
  Started: day(g.started), Finished: day(g.finished), Last_played: day(g.last_played), [ID]: g.name,
});
const hundreds = (list) => Array.from({ length: Math.ceil(list.length / 100) }, (_, i) => list.slice(i * 100, i * 100 + 100));
const unknown = () => new ReportError('Grist gave an answer Vestigo does not know');

function client(config, fetch) {
  return async function ask(method, path, body, also = []) {
    const { status, data } = await request(`${config.api}/api/docs/${config.doc}${path}`, { name: 'Grist', method, body, fetch, also: [400, 401, 403, 404, ...also], headers: { Authorization: `Bearer ${config.token}` } });
    const says = String(data?.error || '').slice(0, 200).replace(/[.\s]+$/, '');
    if (status === 401 || (status === 400 && /api key/i.test(says))) throw new ReportError('Grist turned down the API key', { field: 'token' });
    if (status === 403) throw new ReportError('Grist does not let this API key change that document. It needs to be an editor or the owner', { field: 'token' });
    if (status === 404 && !also.includes(404)) throw new ReportError('Grist has no document at that link, or this API key can’t see it', { field: 'link' });
    if (status === 400 && !also.includes(400)) throw new ReportError(`Grist did not accept that${says ? `: ${says}` : ''}`);
    return { status, data, says };
  };
}
async function tables(ask) {
  const { data } = await ask('GET', '/tables');
  if (!Array.isArray(data?.tables)) throw unknown();
  return data.tables;
}

/** The columns of ours the table still has; made when the table is not there. */
async function columns(ask) {
  if (!(await tables(ask)).some((t) => t?.id === TABLE)) {
    const widgetOptions = JSON.stringify({ choices: Object.values(STATUS) });
    const { data } = await ask('POST', '/tables', { tables: [{ id: TABLE, columns: Object.entries(COLUMNS).map(([id, [label, type]]) => ({ id, fields: { label, type, ...(type === 'Choice' ? { widgetOptions } : {}) } })) }] });
    if (data?.tables?.[0]?.id !== TABLE) throw unknown();
    return Object.keys(COLUMNS);
  }
  const { data } = await ask('GET', `/tables/${TABLE}/columns`);
  if (!Array.isArray(data?.columns)) throw unknown();
  // (a formula column works out its own values, and refuses ours)
  const has = new Map(data.columns.filter((c) => !c?.fields?.isFormula || !c.fields.formula).map((c) => [c?.id, c?.fields?.type]));
  const fits = (id) => COLUMNS[id].slice(1).includes(has.get(id)) || has.get(id) === 'Any';
  for (const id of ['Name', ID]) {
    if (!fits(id)) throw new ReportError(`The ${TABLE} table in Grist lost its “${COLUMNS[id][0]}” column. Put it back as text with the ID ${id}, or delete the table to have it made again`);
  }
  return Object.keys(COLUMNS).filter(fits);
}

export const grist = {
  id: 'grist',
  label: 'Grist',
  about: 'A table of your games in Grist, on getgrist.com or a server of your own: status, hours, rating, dates, platforms and genres, kept up to date.',
  site: 'https://www.getgrist.com',
  onPhone: true,
  fields: [
    { key: 'link', label: 'Link to a document', placeholder: 'https://docs.getgrist.com/abc123/Games', help: 'Open the document in a browser and copy its address. The table is made in it.' },
    { key: 'token', label: 'API key', secret: true, placeholder: '', help: 'In Grist, open Profile settings and create one under API.' },
  ],
  notes: [
    `The table’s ID is ${TABLE}. You can give it another name, but keep that ID.`,
    'You can add columns and pages of your own. The columns Vestigo fills follow Vestigo, so change those here.',
    'A game removed from Vestigo stays in Grist.',
  ],

  check(config) {
    const typed = String(config.link || '').trim();
    const whole = address(typed ? typed.replace(/[?#].*$/, '') : typed); // (says what is wrong with the address itself)
    const u = new URL(whole);
    // https://team.getgrist.com/<document>/<name>, http://server/o/<team>/<document>/<name>, or /doc/<document>
    const m = /^(.*?\/o\/[^/]+|)\/(?:doc\/)?([A-Za-z0-9~_-]{6,80})(?:\/|$)/.exec(u.pathname);
    if (!m || /^(?:o|p|ws|api|account|admin|login|signin)$/i.test(m[2])) throw new ReportError('That is not a link to a Grist document. Open the document first, then copy the address', { status: 400, field: 'address' });
    return { link: whole, api: `${u.origin}${m[1]}`, doc: m[2], token: String(config.token || '').replace(/^Bearer\s+/i, '') };
  },
  where: (config) => `${new URL(config.link).host}, document ${config.doc.slice(0, 12)}`,

  rows({ db, settings }) {
    const names = gameNames({ db, settings });
    return { rows: libraryGames(db).map((g) => { const game = { ...g, name: names.of(g.id) }; return { key: String(g.id), sig: JSON.stringify(values(game)), title: g.title, game, names }; }) };
  },

  batch: 500,
  async send(rows, { config, fetch }) {
    const ask = client(config, fetch);
    const cols = await columns(ask);
    const { data } = await ask('GET', `/tables/${TABLE}/records`);
    if (!Array.isArray(data?.records)) throw unknown();
    const { done, update, create } = pairUp(rows, data.records.map((p) => ({ id: p?.id, name: p?.fields?.[ID], called: p?.fields?.Name })), titleOf);
    const fields = (r) => { const v = values(r.game); return Object.fromEntries(cols.map((c) => [c, v[c]])); };
    const parts = [
      ...hundreds(update).map((list) => ({ key: 'PATCH', list, records: list.map(({ row, r }) => ({ id: row, fields: fields(r) })) })),
      ...hundreds(create).map((list) => ({ key: 'POST', list, records: list.map(({ r }) => ({ fields: fields(r) })) })),
    ];
    let no = null;
    await each(parts, async ({ key: method, list, records }) => {
      const { status, says } = await ask(method, `/tables/${TABLE}/records`, { records }, [400]);
      if (status === 400) { no = says; return false; } // (a hundred it won't take hold up no others)
      done.push(...list.map(({ r }) => r.key));
      return true;
    }).catch((err) => { if (!done.length) throw err; });
    if (no != null && !done.length) throw new ReportError(`Grist did not accept these games${no ? `: ${no}` : ''}`);
    return done;
  },
  async test({ config, fetch }) {
    const ask = client(config, fetch);
    await tables(ask);
    return 'Grist answered, and the API key can open that document.';
  },
};
