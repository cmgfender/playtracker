// Notion (notion.so): a database of your games on a page you share with it, through Notion's own API.
//
//  - The database is made on that page the first time, and found there by its name afterwards.
//  - A game's row is found by its Vestigo ID, so sending twice never adds it twice, and a send cut
//    off halfway is safe to repeat. The ID names the library too: a game another Vestigo library (the
//    iPhone's own beside a server's) has a row for is left to it, not doubled or changed back and forth.
//  - Columns you add are left alone. One of ours that you delete or rename is no longer filled in.
//  - Notion takes about three requests a second, and says how long to wait past that.
import { ReportError, each, request } from './common.js';
import { gameNames, libraryGames } from './library.js';

const API = 'https://api.notion.com/v1';
const VERSION = '2025-09-03';
const TITLE = 'Vestigo games';
const ID = 'Vestigo ID';
const STATUS = { playing: 'Playing', backlog: 'Backlog', paused: 'Paused', beaten: 'Beaten', completed: 'Completed', dropped: 'Dropped', wishlist: 'Wishlist' };
const COLORS = { Playing: 'blue', Backlog: 'gray', Paused: 'yellow', Beaten: 'green', Completed: 'purple', Dropped: 'red', Wishlist: 'pink' };
const COLUMNS = {
  Name: { title: {} },
  Status: { select: { options: Object.values(STATUS).map((name) => ({ name, color: COLORS[name] })) } },
  Hours: { number: { format: 'number' } }, Rating: { number: { format: 'number' } },
  Platforms: { multi_select: {} }, Genres: { multi_select: {} }, Developers: { multi_select: {} },
  Released: { number: { format: 'number' } },
  Started: { date: {} }, Finished: { date: {} }, 'Last played': { date: {} },
  [ID]: { rich_text: {} },
};

const text = (s) => [{ text: { content: String(s).slice(0, 2000) } }];
const plain = (list) => (Array.isArray(list) ? list.map((t) => t?.plain_text ?? t?.text?.content ?? '').join('') : '');
const titleOf = (g) => g.title.slice(0, 2000);
// (an option's name can't hold a comma)
const many = (list) => list.slice(0, 100).map((n) => ({ name: n.replace(/\s*,\s*/g, ' ').slice(0, 100) }));
const values = (g) => ({
  Name: text(g.title), Status: g.status ? { name: STATUS[g.status] } : null, Hours: g.hours, Rating: g.rating,
  Platforms: many(g.platforms), Genres: many(g.genres), Developers: many(g.developers), Released: g.released,
  Started: g.started && { start: g.started }, Finished: g.finished && { start: g.finished }, 'Last played': g.last_played && { start: g.last_played },
  [ID]: text(g.name),
});

/** The id at the end of a Notion page link, or null. */
export function pageId(link) {
  const path = String(link || '').trim().split(/[?#]/)[0].replace(/-/g, '');
  return /([0-9a-f]{32})$/i.exec(path)?.[1].toLowerCase() ?? null;
}

/** Asks Notion one thing at a time, no faster than it wants. */
function client(config, fetch) {
  let next = 0;
  return async function ask(method, path, body, also) {
    for (let tries = 0; ; tries++) {
      const wait = next - Date.now();
      if (wait > 0) await new Promise((ok) => setTimeout(ok, wait));
      next = Date.now() + notion.gap;
      try {
        return await request(`${API}${path}`, { name: 'Notion', method, body, fetch, also, headers: { Authorization: `Bearer ${config.token}`, 'Notion-Version': VERSION } });
      } catch (err) {
        if (!(err.retryAfter <= 60) || tries >= 3) throw err;
        next = Date.now() + err.retryAfter * 1000;
      }
    }
  };
}
const unshared = () => new ReportError('Notion can’t see that page. Open it in Notion and add your connection under ••• › Connections', { field: 'page' });
const unknown = () => new ReportError('Notion gave an answer Vestigo does not know');
/** The list in an answer. Anything else stops the send: taken for an empty list, it would add everything twice. */
const results = (data) => { if (!Array.isArray(data?.results)) throw unknown(); return data.results; };

/** The database on the page: its rows' source and the columns of ours it still has; made when it is not there. */
async function table(ask, config) {
  let found = null;
  for (let cursor = ''; !found;) {
    const { status, data } = await ask('GET', `/blocks/${config.page}/children?page_size=100${cursor && `&start_cursor=${encodeURIComponent(cursor)}`}`, undefined, [404]);
    if (status === 404) throw unshared();
    found = results(data).find((b) => b?.type === 'child_database' && b.child_database?.title === TITLE)?.id;
    if (found || !data.has_more) break;
    if (!data.next_cursor || data.next_cursor === cursor) throw unknown();
    cursor = data.next_cursor;
  }
  const db = found ? await ask('GET', `/databases/${found}`)
    : await ask('POST', '/databases', { parent: { type: 'page_id', page_id: config.page }, title: text(TITLE), icon: { type: 'emoji', emoji: '🎮' }, initial_data_source: { properties: COLUMNS } });
  const source = db?.data_sources?.[0]?.id;
  if (!source) throw unknown();
  const properties = (await ask('GET', `/data_sources/${source}`))?.properties;
  if (!properties || typeof properties !== 'object') throw unknown();
  const has = (name) => properties[name]?.type === Object.keys(COLUMNS[name])[0];
  if (!has(ID)) throw new ReportError(`The ${TITLE} database in Notion lost its “${ID}” column. Put it back as text, or delete the database to have it made again`);
  // (the title can be called anything: it is always there)
  const title = Object.keys(properties).find((k) => properties[k]?.type === 'title');
  if (!title) throw unknown();
  return { source, title, columns: Object.keys(COLUMNS).filter((n) => n !== 'Name' && has(n)) };
}

export const notion = {
  id: 'notion',
  label: 'Notion',
  about: 'A database of your games in Notion: status, hours, rating, dates, platforms and genres, kept up to date.',
  site: 'https://www.notion.com/help/create-integrations-with-the-notion-api',
  onPhone: true,
  fields: [
    { key: 'page', label: 'Link to a Notion page', placeholder: 'https://www.notion.so/Games-0123456789abcdef0123456789abcdef', help: 'The database is made on this page. Open the page’s ••• menu, choose Connections, and add your connection.' },
    { key: 'token', label: 'Connection secret', secret: true, placeholder: 'ntn_...', help: 'Make an internal connection at notion.so/my-integrations that can read, insert and update content, and copy its secret.' },
  ],
  notes: [
    `The database is called ${TITLE}. Keep that name, and keep it on the same page.`,
    'You can add columns and views of your own. The columns Vestigo fills follow Vestigo, so change those here.',
    'Notion takes about three games a second, so a large library takes a few minutes the first time.',
    'A game removed from Vestigo stays in Notion.',
    'Vestigo on your phone and on a server can share the database. The first one to add a game keeps its row.',
  ],
  gap: 350, // ms between requests

  check(config) {
    const page = pageId(config.page);
    if (!page) throw new ReportError('That is not a link to a Notion page. Copy it with Share › Copy link', { status: 400, field: 'page' });
    return { page, token: String(config.token || '') };
  },
  where: (config) => `page ${config.page.slice(0, 8)}…`,

  rows({ db, settings }) {
    const names = gameNames({ db, settings });
    return { rows: libraryGames(db).map((g) => { const game = { ...g, name: names.of(g.id) }; return { key: String(g.id), sig: JSON.stringify(values(game)), title: g.title, game, names }; }) };
  },

  batch: 20,
  async send(rows, { config, fetch }) {
    const ask = client(config, fetch);
    const { source, title, columns } = await table(ask, config);
    const there = await ask('POST', `/data_sources/${source}/query`, { page_size: 100, filter: { or: rows.flatMap((r) => [{ property: ID, rich_text: { equals: r.game.name } }, { property: title, title: { equals: titleOf(r.game) } }]) } });
    const pages = new Map(); const gone = new Map(); const theirs = new Set();
    for (const p of results(there)) {
      const name = plain(p?.properties?.[ID]?.rich_text); const called = plain(p?.properties?.[title]?.title);
      if (!p?.id || !name) continue; // (a row of your own)
      const where = rows[0].names.where(name);
      if (where === 'here') pages.set(name, p.id); else if (where === 'gone') gone.set(called, p.id); else theirs.add(called);
    }
    let refused = 0;
    const done = await each(rows, async (r) => {
      const v = values(r.game);
      const properties = { [title]: { title: v.Name } };
      for (const name of columns) properties[name] = { [Object.keys(COLUMNS[name])[0]]: v[name] ?? null };
      const called = titleOf(r.game); let page = pages.get(r.game.name);
      if (!page && gone.has(called)) { page = gone.get(called); gone.delete(called); }
      if (!page && theirs.has(called)) return true;
      // (its cover is set once: a picture you choose later stays)
      const { status } = page ? await ask('PATCH', `/pages/${page}`, { properties }, [400])
        : await ask('POST', '/pages', { parent: { type: 'data_source_id', data_source_id: source }, properties, ...(r.game.cover ? { cover: { type: 'external', external: { url: r.game.cover } } } : {}) }, [400]);
      if (status === 400) { refused++; return false; } // (one game Notion won't take holds up no other)
      return true;
    });
    if (refused && !done.length) throw new ReportError('Notion did not accept these games');
    return done;
  },
  async test({ config, fetch }) {
    const { status, data } = await client(config, fetch)('GET', `/blocks/${config.page}/children?page_size=1`, undefined, [404]);
    if (status === 404) throw unshared();
    results(data);
    return 'Notion answered, and the page is shared with your connection.';
  },
};
