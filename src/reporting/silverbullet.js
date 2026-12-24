// SilverBullet (silverbullet.md), a notes server of your own: a page per game, with its status, hours,
// dates and rating as attributes, written as files through its HTTP API.
//
//  - What you write in a page is never touched: only the attributes below are set, in place. A page is
//    written over only as it was when it was read (If-Match), so words typed meanwhile are never lost.
//  - Where each page is was noted when it was sent. One you move, rename or delete is yours from then on,
//    and is not made again: asking every page of a space for its game would read all of it.
//  - A page you already had under a game's name is used rather than doubled, as with Obsidian.
import { ReportError, address, each, request } from './common.js';
import { gameNames, libraryGames } from './library.js';
import { noteName, propertiesOf, property, withProperties } from './obsidian.js';

/** A title as a page name: @ and $ point inside a page there. */
const pageName = (title) => noteName(title).replace(/[@$]/g, '').replace(/\s+/g, ' ').trim() || 'Untitled game';

const ask = async (config, method, path, { fetch, body, headers = {} }) => {
  // (X-Sync-Mode: a page is answered as its text, not with the app that shows it)
  const r = await request(`${config.url}/.fs/${path.split('/').map(encodeURIComponent).join('/')}`, {
    name: 'SilverBullet', method, raw: true, body, fetch, also: [404, 412],
    headers: { Accept: 'text/markdown, */*', 'X-Sync-Mode': 'true', ...(config.token ? { Authorization: `Bearer ${config.token}` } : {}), ...(body === undefined ? {} : { 'Content-Type': 'text/markdown' }), ...headers },
  });
  return r;
};
/** A page's text and what it takes to write over just that; null when there is none. */
async function read(config, path, fetch) {
  const { status, data, etag } = await ask(config, 'GET', path, { fetch });
  if (status === 404) return null;
  if (status !== 200 || !etag) throw new ReportError('SilverBullet did not say which version of a page it sent. It needs a newer version');
  return { text: data, etag: etag.replace(/^W\//, '') };
}

export const silverbullet = {
  id: 'silverbullet',
  label: 'SilverBullet',
  about: 'Your own SilverBullet space gets a page for each game, with its status, hours, dates and rating as attributes. What you write in a page is left alone.',
  site: 'https://silverbullet.md',
  onPhone: true,
  fields: [
    { key: 'url', label: 'Your SilverBullet address', placeholder: 'http://192.168.1.20:3000', help: 'The address you open your space at.' },
    { key: 'token', label: 'API token', secret: true, optional: true, placeholder: '', help: 'Make one in SilverBullet’s dashboard. Leave it empty if your space has no sign-in.' },
    { key: 'folder', label: 'Folder', optional: true, placeholder: 'Games', help: 'Where the pages go. Games, unless you say otherwise.' },
  ],
  notes: [
    'Status, rating and dates follow Vestigo, so change them here and not in the page.',
    'Each page has type: game among its attributes, so a query can list your games.',
    'A page you already had for a game keeps your own values. Only its hours, last day and empty attributes are filled in.',
    'A page you move, rename or delete is not made again, and no longer kept up. Your wishlist is not sent.',
    'If you use Vestigo on your phone and on a server, the first one to write a game’s page keeps it.',
  ],

  check(config) {
    const folder = String(config.folder || 'Games').split('/').map((s) => s.trim()).filter(Boolean);
    if (folder.some((s) => /^\.|[\\:*?"<>|#^[\]@$]/.test(s))) throw new ReportError('Use a plain folder name, such as Games', { status: 400, field: 'folder' });
    return { url: address(config.url).replace(/\/\.fs$/, ''), token: String(config.token || '').replace(/^Bearer\s+/i, ''), folder: folder.join('/') || 'Games' };
  },
  where: (config) => `${new URL(config.url).host}, folder ${config.folder}`,

  rows({ db, settings }) {
    const names = gameNames({ db, settings });
    // (where each page is, noted with what it was sent)
    const at = new Map();
    for (const { key, sig } of db.prepare("SELECT key, sig FROM reports_sent WHERE target = 'silverbullet'").all()) try { at.set(key, JSON.parse(sig)[0]); } catch { /* sent as if new */ }
    return { rows: libraryGames(db, { wishlist: false }).map((g) => {
      const key = names.of(g.id); const props = propertiesOf(g); const path = at.get(key) ?? null;
      return { key, sig: JSON.stringify([path, props]), title: g.title, path, names, props };
    }) };
  },

  batch: 25,
  async send(rows, { config, fetch }) {
    const paths = new Map();
    const done = await each(rows, async (r) => {
      let { path } = r; let had = path ? await read(config, path, fetch) : null;
      const idOf = (page) => property(page.text, 'vestigo_id') || property(page.text, 'vestigo_link');
      if (path && (!had || idOf(had) !== r.key)) return; // (moved, deleted or given to something else: yours)
      if (!path) {
        const name = `${config.folder}/${pageName(r.title)}`;
        for (let n = 0; ; n++) {
          path = `${name}${n === 0 ? '' : ` (${n === 1 && r.props.released ? r.props.released : n + 1})`}.md`;
          had = await read(config, path, fetch);
          const of = had && idOf(had); const where = of && r.names.where(of);
          if (!of || of === r.key || where === 'gone') break;
          if (where === 'elsewhere') return; // (another library of yours keeps it)
          if (n === 20) throw new ReportError('SilverBullet has too many pages with the same name');
        }
      }
      paths.set(r.key, path);
      const mine = had !== null && !property(had.text, 'vestigo_id');
      const text = withProperties(had?.text ?? (r.props.cover ? `![](${r.props.cover})\n` : ''), { ...r.props, [mine ? 'vestigo_link' : 'vestigo_id']: r.key }, { mine });
      if (text === had?.text) return;
      const { status } = await ask(config, 'PUT', path, { fetch, body: text, headers: had ? { 'If-Match': had.etag } : { 'If-None-Match': '*' } });
      if (status === 412) { paths.delete(r.key); return false; } // (changed since it was read: next time)
      if (status === 404) throw new ReportError('SilverBullet was not found at that address');
      // (an answer from something in between is no proof: a new page is looked at once more)
      if (!had && (await read(config, path, fetch))?.text !== text) throw new ReportError('SilverBullet did not keep a page it was sent');
    });
    return done.map((key) => { const r = rows.find((x) => x.key === key); return { key, sig: JSON.stringify([paths.get(key) ?? r.path, r.props]) }; });
  },
  async test({ config, fetch }) {
    const { status, data } = await request(`${config.url}/.fs`, { name: 'SilverBullet', method: 'GET', fetch, also: [404], headers: { 'X-Sync-Mode': 'true', ...(config.token ? { Authorization: `Bearer ${config.token}` } : {}) } });
    if (status === 404 || !Array.isArray(data)) throw new ReportError('That address answered, but not as SilverBullet does', { field: 'url' });
    return 'SilverBullet answered. Your pages are ready to be sent.';
  },
};
