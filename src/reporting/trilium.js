// Trilium (triliumnotes.org), a notes server of your own: a note per game, through its ETAPI.
//
//  - The facts are labels on the note, so Trilium can list, sort and search by them. The notes are put in
//    one Games note, which shows them as a table.
//  - A note has a fixed ID, made from this library and the game: it is found wherever you move it and
//    whatever you call it, and a send cut off halfway never makes two.
//  - What you write in a note is never touched: once it is made, only the labels below are kept up.
import { ReportError, address, each, request } from './common.js';
import { gameNames, libraryGames } from './library.js';

/** Each label: how Trilium is to show it, and what it is called. */
const LABELS = {
  status: ['text', 'Status'], hours: ['number,precision=1', 'Hours'], rating: ['number,precision=1', 'Rating'],
  platforms: ['text', 'Platforms'], genres: ['text', 'Genres'], developers: ['text', 'Developers'], released: ['number', 'Released'],
  started: ['date', 'Started'], finished: ['date', 'Finished'], lastPlayed: ['date', 'Last played'],
};
const values = (g) => {
  const all = {
    status: g.status, hours: g.hours, rating: g.rating, platforms: g.platforms.join(', '), genres: g.genres.join(', '), developers: g.developers.join(', '),
    released: g.released, started: g.started, finished: g.finished, lastPlayed: g.last_played,
  };
  return Object.fromEntries(Object.entries(all).map(([k, v]) => [k, v == null ? '' : String(v)]));
};
const html = (s) => String(s).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const titleOf = (g) => g.title.replace(/\s+/g, ' ').trim().slice(0, 300) || 'Untitled game';
const titleIn = (sig) => { try { return JSON.parse(sig).title; } catch { return undefined; } };
const unknown = () => new ReportError('Trilium gave an answer Vestigo does not know');

function client(config, fetch) {
  return async function ask(method, path, body, also = []) {
    const { status, data } = await request(`${config.url}/etapi${path}`, { name: 'Trilium', method, body, fetch, also: [400, 401, 403, 404, 409], headers: { Authorization: config.token } });
    if (status === 401) throw new ReportError('Trilium turned down the ETAPI token', { field: 'token' });
    if (status === 403) throw new ReportError('Trilium does not let that token change notes');
    if (status === 404 && typeof data?.code !== 'string') throw new ReportError('Trilium was not found at that address', { field: 'url' });
    if (status >= 400 && !also.includes(status)) throw new ReportError(`Trilium did not accept that${data?.message ? `: ${String(data.message).slice(0, 200).replace(/[.\s]+$/, '')}` : ''}`);
    return { status, data };
  };
}

/** A note's own labels, by name: { id, value }. */
async function read(ask, id) {
  const { status, data } = await ask('GET', `/notes/${id}`, undefined, [404]);
  if (status === 404) return null;
  if (data?.noteId !== id || !Array.isArray(data.attributes)) throw unknown();
  const own = new Map();
  for (const a of data.attributes) if (a?.noteId === id && a.type === 'label' && !own.has(a.name)) own.set(a.name, { id: a.attributeId, value: String(a.value ?? '') });
  own.title = data.title;
  return own;
}
/** Makes a note, or finds it was made after all; then its labels. */
async function make(ask, note) {
  const { status, data } = await ask('POST', '/create-note', note, [409]);
  if (status !== 409 && data?.note?.noteId !== note.noteId) throw unknown();
  const own = await read(ask, note.noteId);
  if (!own) throw unknown();
  return own;
}
async function label(ask, noteId, own, name, value, more = {}) {
  const has = own.get(name);
  if (!has) { if (value) await ask('POST', '/attributes', { noteId, type: 'label', name, value, ...more }); }
  else if (!value) await ask('DELETE', `/attributes/${has.id}`, undefined, [404]);
  else if (has.value !== value) await ask('PATCH', `/attributes/${has.id}`, { value });
}

/** The Games note the others go in, made when it is not there. How it is shown is set once, and yours after that. */
async function shelf(ask, id) {
  if (await read(ask, id)) return;
  await make(ask, { parentNoteId: 'root', noteId: id, title: 'Games', type: 'book', content: '' });
}
async function dress(ask, id) {
  const own = await read(ask, id);
  if (!own) throw unknown();
  if (own.has('vestigo')) return;
  for (const [name, [kind, alias]] of Object.entries(LABELS)) if (!own.has(`label:${name}`)) await label(ask, id, own, `label:${name}`, `promoted,alias=${alias},single,${kind}`, { isInheritable: true });
  if (!own.has('viewType')) await label(ask, id, own, 'viewType', 'table');
  await label(ask, id, own, 'vestigo', 'games'); // (last: until it is there, the rest is looked at again)
}

export const trilium = {
  id: 'trilium',
  label: 'Trilium',
  about: 'Your own Trilium server gets a note for each game, with its status, hours, dates and rating as labels. What you write in a note is left alone.',
  site: 'https://triliumnotes.org',
  onPhone: true,
  fields: [
    { key: 'url', label: 'Your Trilium address', placeholder: 'http://192.168.1.20:8080' },
    { key: 'token', label: 'ETAPI token', secret: true, placeholder: '', help: 'In Trilium, open Options › ETAPI and create one.' },
  ],
  notes: [
    'The notes go in a note called Games, shown as a table. You can move or rename it, and any note in it.',
    'Status, rating and dates follow Vestigo, so change them here and not in the note.',
    'A note you delete is made again when the game changes. A game removed from Vestigo keeps its note.',
    'If you use Vestigo on your phone and on a server, each makes its own Games note, so turn this on in only one of them.',
  ],

  check: (config) => ({ url: address(config.url).replace(/\/etapi$/, ''), token: String(config.token || '').trim().replace(/^Bearer\s+/i, '') }),
  where: (config) => new URL(config.url).host,

  rows({ db, settings }) {
    const names = gameNames({ db, settings });
    // (every title a note was sent with, or may have been when no answer came)
    const called = new Map();
    for (const x of db.prepare("SELECT key, sig FROM reports_sent WHERE target IN ('trilium', 'trilium:trying')").all()) called.set(x.key, [...(called.get(x.key) || []), titleIn(x.sig)]);
    return { rows: libraryGames(db).map((g) => ({
      key: String(g.id), sig: JSON.stringify({ of: names.of(g.id), title: titleOf(g), ...values(g) }), title: g.title, game: g, called: called.get(String(g.id)) || [],
      shelf: `vestigo_${names.library}`, id: `vestigo_${names.of(g.id).replaceAll('-', '_')}`,
    })) };
  },

  batch: 25,
  async send(rows, { config, fetch, memo = new Map() }) {
    const ask = client(config, fetch);
    const parent = rows[0].shelf;
    if (!memo.has('shelf')) { await shelf(ask, parent); await dress(ask, parent); memo.set('shelf', true); }
    return each(rows, async (r) => {
      const cover = r.game.cover ? `<p><img src="${html(r.game.cover)}" alt="" width="260"></p>` : '';
      const own = await read(ask, r.id) || await make(ask, { parentNoteId: parent, noteId: r.id, title: titleOf(r.game), type: 'text', content: cover });
      // (a note you gave another name keeps it)
      const title = titleOf(r.game);
      if (own.title !== title && r.called.includes(own.title)) await ask('PATCH', `/notes/${r.id}`, { title });
      for (const [name, value] of Object.entries(values(r.game))) await label(ask, r.id, own, name, value);
    });
  },
  async test({ config, fetch }) {
    const { data } = await client(config, fetch)('GET', '/app-info');
    if (typeof data?.appVersion !== 'string') throw unknown();
    return `Trilium ${data.appVersion.slice(0, 20)} answered.`;
  },
};
