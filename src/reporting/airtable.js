// Airtable (airtable.com): a table of your games in a base of yours, through Airtable's own API.
//
//  - The table is made in that base the first time, and found there by its name afterwards.
//  - A game's row is found by its Vestigo ID, as in Notion: a send cut off halfway is safe to repeat,
//    and a row of another Vestigo library is left to it.
//  - Columns you add are left alone. One of ours that you delete or rename is no longer filled in.
//  - The free plan allows 1,000 requests a month. A hundred games take at most twelve, and it is sent to
//    no more than every six hours by itself.
import { ReportError, each, request } from './common.js';
import { gameNames, libraryGames } from './library.js';

const API = 'https://api.airtable.com/v0';
const TITLE = 'Vestigo games';
const ID = 'Vestigo ID';
const STATUS = { playing: 'Playing', backlog: 'Backlog', paused: 'Paused', beaten: 'Beaten', completed: 'Completed', dropped: 'Dropped', wishlist: 'Wishlist' };
const DAY = { type: 'date', options: { dateFormat: { name: 'iso' } } };
const TEXT = { type: 'singleLineText' };
const number = (precision) => ({ type: 'number', options: { precision } });
const COLUMNS = {
  Name: TEXT,
  Status: { type: 'singleSelect', options: { choices: Object.values(STATUS).map((name) => ({ name })) } },
  Hours: number(1), Rating: number(1),
  Platforms: TEXT, Genres: TEXT, Developers: TEXT,
  Released: number(0),
  Started: DAY, Finished: DAY, 'Last played': DAY,
  [ID]: TEXT,
};

const titleOf = (g) => g.title.replace(/\s+/g, ' ').trim().slice(0, 1000);
const values = (g) => ({
  Name: titleOf(g), Status: STATUS[g.status] || null, Hours: g.hours, Rating: g.rating,
  Platforms: g.platforms.join(', '), Genres: g.genres.join(', '), Developers: g.developers.join(', '), Released: g.released,
  Started: g.started, Finished: g.finished, 'Last played': g.last_played, [ID]: g.name,
});
/** Text inside a formula. */
const quoted = (s) => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
const tens = (list) => Array.from({ length: Math.ceil(list.length / 10) }, (_, i) => list.slice(i * 10, i * 10 + 10));

const unknown = () => new ReportError('Airtable gave an answer Vestigo does not know');
const refused = () => new ReportError('Airtable can’t open that base with this token. Give the token this base and all four permissions');

/** Asks Airtable one thing at a time: five a second is its limit. */
function client(config, fetch) {
  let next = 0;
  return async function ask(method, path, body, also = []) {
    const wait = next - Date.now();
    if (wait > 0) await new Promise((ok) => setTimeout(ok, wait));
    next = Date.now() + airtable.gap;
    const { status, data } = await request(`${API}${path}`, { name: 'Airtable', method, body, fetch, also: [403, 404, ...also], headers: { Authorization: `Bearer ${config.token}` } });
    if (status === 403 || status === 404) throw refused();
    return { status, data };
  };
}

async function tables(ask, config) {
  const { data } = await ask('GET', `/meta/bases/${config.base}/tables`);
  if (!Array.isArray(data?.tables)) throw unknown();
  return data.tables;
}

/** The table and the columns of ours it still has; made when it is not there. */
async function table(ask, config) {
  const t = (await tables(ask, config)).find((x) => x?.name === TITLE)
    || (await ask('POST', `/meta/bases/${config.base}/tables`, { name: TITLE, description: 'Kept up to date by Vestigo.', fields: Object.entries(COLUMNS).map(([name, c]) => ({ name, ...c })) })).data;
  if (typeof t?.id !== 'string' || !Array.isArray(t.fields)) throw unknown();
  const has = new Map(t.fields.map((f) => [f?.name, f?.type]));
  for (const name of ['Name', ID]) {
    if (has.get(name) !== COLUMNS[name].type) throw new ReportError(`The ${TITLE} table in Airtable lost its “${name}” column. Put it back as single line text, or delete the table to have it made again`);
  }
  return { id: t.id, columns: Object.keys(COLUMNS).filter((n) => has.get(n) === COLUMNS[n].type) };
}

/** The rows that are, or could be, these games'. */
async function existing(ask, path, rows) {
  const filterByFormula = `OR(${rows.flatMap((r) => [`{${ID}}=${quoted(r.game.name)}`, `{Name}=${quoted(titleOf(r.game))}`]).join(',')})`;
  const out = [];
  for (let offset; ;) {
    const { data } = await ask('POST', `${path}/listRecords`, { filterByFormula, fields: ['Name', ID], pageSize: 100, ...(offset ? { offset } : {}) });
    if (!Array.isArray(data?.records)) throw unknown();
    out.push(...data.records);
    if (!data.offset) return out;
    if (data.offset === offset) throw unknown();
    offset = data.offset;
  }
}

export const airtable = {
  id: 'airtable',
  label: 'Airtable',
  about: 'A table of your games in Airtable: status, hours, rating, dates, platforms and genres, kept up to date.',
  site: 'https://airtable.com',
  onPhone: true,
  fields: [
    { key: 'base', label: 'Link to a base', placeholder: 'https://airtable.com/appAbCdEfGhIjKlMn', help: 'Open the base in a browser and copy its address. The table is made in it.' },
    { key: 'token', label: 'Personal access token', secret: true, placeholder: 'pat...', help: 'Make one at airtable.com/create/tokens. Add that base, and the scopes data.records:read, data.records:write, schema.bases:read and schema.bases:write.' },
  ],
  notes: [
    `The table is called ${TITLE}. Keep that name.`,
    'You can add columns and views of your own. The columns Vestigo fills follow Vestigo, so change those here.',
    'Airtable’s free plan allows 1,000 requests a month, so changes go every six hours at most. Send now sends them at once.',
    'A base on the free plan holds 1,000 rows. Games past that are refused.',
    'A game removed from Vestigo stays in Airtable.',
  ],
  gap: 220, // ms between requests
  every: 6 * 3_600_000,

  check(config) {
    const base = /(?:^|\/)(app[A-Za-z0-9]{14})(?=$|[/?#])/.exec(String(config.base || '').trim())?.[1];
    if (!base) throw new ReportError('That is not a link to an Airtable base. It has a part that starts with app', { status: 400 });
    return { base, token: String(config.token || '').replace(/^Bearer\s+/i, '') };
  },
  where: (config) => `base ${config.base}`,

  rows({ db, settings }) {
    const names = gameNames({ db, settings });
    return { rows: libraryGames(db).map((g) => { const game = { ...g, name: names.of(g.id) }; return { key: String(g.id), sig: JSON.stringify(values(game)), title: g.title, game, names }; }) };
  },

  batch: 100,
  async send(rows, { config, fetch }) {
    const ask = client(config, fetch);
    const { id, columns } = await table(ask, config);
    const path = `/${config.base}/${id}`;
    const mine = new Map(); const gone = new Map(); const theirs = new Set();
    for (const p of await existing(ask, path, rows)) {
      const name = p?.fields?.[ID]; const called = p?.fields?.Name;
      if (typeof p?.id !== 'string' || !name) continue; // (a row of your own)
      const where = rows[0].names.where(name);
      if (where === 'here') mine.set(name, p.id); else if (where === 'gone') gone.set(called, p.id); else theirs.add(called);
    }
    const done = []; const update = []; const create = [];
    for (const r of rows) {
      const v = values(r.game); const called = titleOf(r.game);
      let row = mine.get(r.game.name);
      if (!row && gone.has(called)) { row = gone.get(called); gone.delete(called); }
      if (!row && theirs.has(called)) { done.push(r.key); continue; }
      const one = { key: r.key, record: { ...(row ? { id: row } : {}), fields: Object.fromEntries(columns.map((n) => [n, v[n]])) } };
      (row ? update : create).push(one);
    }
    const parts = [...tens(update).map((list) => ({ key: 'PATCH', list })), ...tens(create).map((list) => ({ key: 'POST', list }))];
    let no = null;
    await each(parts, async ({ key: method, list }) => {
      const { status, data } = await ask(method, path, { records: list.map((x) => x.record), typecast: true }, [422]);
      if (status === 422) { no = String(data?.error?.message || data?.error?.type || '').slice(0, 200); return false; } // (ten it won't take hold up no others)
      if (!Array.isArray(data?.records)) throw unknown();
      done.push(...list.map((x) => x.key));
      return true;
    }).catch((err) => { if (!done.length) throw err; });
    if (no != null && !done.length) throw new ReportError(`Airtable did not accept these games${no ? `: ${no.replace(/[.\s]+$/, '')}` : ''}`);
    return done;
  },
  async test({ config, fetch }) {
    await tables(client(config, fetch), config);
    return 'Airtable answered, and the token can open that base.';
  },
};
