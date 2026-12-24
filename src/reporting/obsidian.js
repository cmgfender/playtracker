// Obsidian (obsidian.md): a note per game, with its status, hours, dates and rating as properties.
//
// Obsidian has no API of its own. Its Local REST API plugin gives one to the vault that is open, over
// your own network. The properties are the ones the Game Tracker plugin reads, so its board works.
//
//  - What you write in a note is never touched: only the properties below are set, in place.
//  - A note is found by its vestigo_id, wherever you (or Game Tracker) move it or whatever you call it.
//  - A note you already had for a game, in the same folder, is used rather than doubled. It is marked
//    vestigo_link, and there only the hours and last day are kept up: the rest is filled where empty.
//  - A note another Vestigo library keeps (the iPhone's own beside a server's) is left to it, and no
//    second one is made: two libraries would otherwise change it back and forth. One of ours whose
//    game was deleted goes to the next game of that name.
import { ReportError, address, each, request } from './common.js';
import { gameNames, libraryGames } from './library.js';

/** Kept up in every note Vestigo made; in a note of yours only KEPT is. */
const KEPT = new Set(['hours', 'last_played', 'vestigo_link']);
const NAME = 'Obsidian';

/** A title as a file name Obsidian can hold and link to. */
export function noteName(title) {
  // eslint-disable-next-line no-control-regex
  const s = String(title).replace(/[\u0000-\u001f]/g, ' ').replace(/\s*[:/\\|]+\s*/g, ' - ').replace(/[*?"<>#^[\]]/g, '').replace(/\s+/g, ' ').trim().replace(/^[.\s-]+|[.\s-]+$/g, '').slice(0, 120).trim();
  return s || 'Untitled game';
}
const fold = (s) => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

const yaml = (v) => (Array.isArray(v) ? `[${v.map(yaml).join(', ')}]` : typeof v === 'string' && !/^\d{4}-\d\d-\d\d$/.test(v) ? JSON.stringify(v) : String(v));

/** The properties of a note, split from its text: { lines, rest, eol }, lines null when it has none. */
function split(text) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const m = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)(?:^|\r?\n)---[ \t]*(?:\r?\n|$)/m.exec(text);
  return m && m.index === 0 ? { eol, lines: m[1] ? m[1].split(/\r?\n/) : [], rest: text.slice(m[0].length) } : { eol, lines: null, rest: text };
}
const keyOf = (line) => /^["']?([\w-]+)["']?[ \t]*:/.exec(line)?.[1] ?? null;

/** A note's text with these properties set and those gone taken out; only the empty ones and KEPT are set when it is a note of yours. */
export function withProperties(text, props, { mine = false, gone = [] } = {}) {
  const { eol, lines: had, rest } = split(text);
  const lines = [...(had || [])];
  // (a list or a long text goes on under its name)
  const endOf = (at) => { let end = at + 1; while (end < lines.length && /^(?:[ \t]+\S|-(?:[ \t]|$))/.test(lines[end])) end++; return end; };
  for (const [key, value] of Object.entries(props)) {
    const line = `${key}: ${yaml(value)}`;
    const at = lines.findIndex((l) => keyOf(l) === key);
    if (at < 0) { lines.push(line); continue; }
    const end = endOf(at);
    const empty = end === at + 1 && /^[^:]*:\s*(?:""|''|\[\s*\]|null|~)?\s*$/.test(lines[at]);
    if (!mine || KEPT.has(key) || empty) lines.splice(at, end - at, line);
  }
  for (const key of mine ? [] : gone) {
    const at = lines.findIndex((l) => keyOf(l) === key);
    if (at >= 0) lines.splice(at, endOf(at) - at);
  }
  return `---${eol}${lines.join(eol)}${eol}---${eol}${rest}`;
}
export const property = (text, key) => { const l = split(text).lines?.find((x) => keyOf(x) === key); return l ? l.slice(l.indexOf(':') + 1).trim().replace(/^["']|["']$/g, '') : null; };

/** A game's facts as the properties of its note; what is not known is left out. */
export function propertiesOf(g) {
  const props = {
    type: 'game', status: g.status, platform: g.platforms.length > 1 ? g.platforms : g.platforms[0], genre: g.genres.length ? g.genres : null,
    released: g.released, developer: g.developers.length ? g.developers : null, started: g.started, finished: g.finished, last_played: g.last_played,
    rating: g.rating, hours: g.hours, cover: g.cover,
  };
  for (const k of Object.keys(props)) if (props[k] == null) delete props[k];
  return props;
}

const auth = (config) => ({ Authorization: `Bearer ${config.key}` });
const noteUrl = (config, path) => `${config.url}/vault/${path.split('/').map(encodeURIComponent).join('/')}`;

export const obsidian = {
  id: 'obsidian',
  label: 'Obsidian',
  about: 'Your Obsidian vault gets a note for each game, with its status, hours, dates and rating as properties. What you write in a note is left alone.',
  site: 'https://obsidian.md/plugins?id=obsidian-local-rest-api',
  onPhone: false, // (the plugin runs in Obsidian on a computer, which a phone rarely finds open and in reach)
  fields: [
    { key: 'url', label: 'Address of the Local REST API plugin', placeholder: 'http://192.168.1.20:27123',
      help: 'In Obsidian on your computer, install the Local REST API plugin and turn on its HTTP server. For another device to reach it, set its binding host to 0.0.0.0. The key then crosses your home network unencrypted.' },
    { key: 'key', label: 'API key', secret: true, placeholder: '', help: 'Shown in the plugin’s settings.' },
    { key: 'folder', label: 'Folder', optional: true, placeholder: 'Games', help: 'Where new notes go. Games, unless you say otherwise.' },
  ],
  notes: [
    'Obsidian has to be open on your computer. While it is closed, changes wait. Press Send now when it is open again.',
    'Status, rating and dates follow Vestigo, so change them here and not in the note.',
    'A note you already had for a game keeps your own values. Only its hours, last day and empty properties are filled in.',
    'The properties are the ones the Game Tracker plugin uses. Your wishlist is not sent.',
    'You can move or rename a note. A note you delete is made again when the game changes.',
    'Two Vestigo libraries can share a vault. Give each its own folder, or the first one to write a game’s note keeps it.',
  ],

  check(config) {
    const folder = String(config.folder || 'Games').split('/').map((s) => s.trim()).filter(Boolean);
    if (folder.some((s) => /^\.|[\\:*?"<>|#^[\]]/.test(s))) throw new ReportError('Use a plain folder name, such as Games', { status: 400, field: 'folder' });
    return { url: address(config.url), key: String(config.key || '').replace(/^Bearer\s+/i, ''), folder: folder.join('/') || 'Games' };
  },
  where: (config) => `${new URL(config.url).host}, folder ${config.folder}`,

  rows({ db, settings }) {
    const names = gameNames({ db, settings });
    return { rows: libraryGames(db, { wishlist: false }).map((g) => {
      const props = propertiesOf(g);
      return { key: String(g.id), sig: JSON.stringify([g.title, props]), title: g.title, id: names.of(g.id), names, props };
    }) };
  },

  batch: 25,
  async send(rows, { config, fetch }) {
    const ask = (url, opts) => request(url, { name: NAME, fetch, ...opts, headers: { ...auth(config), ...opts.headers } });
    // every note Vestigo knows, wherever it is now, and every other note in the folder
    const inside = `${config.folder}/`;
    const found = await ask(`${config.url}/search/`, {
      headers: { 'Content-Type': 'application/vnd.olrapi.jsonlogic+json' },
      body: { or: [{ var: 'frontmatter.vestigo_id' }, { var: 'frontmatter.vestigo_link' }, { '==': [{ substr: [{ var: 'path' }, 0, inside.length] }, inside] }] },
    });
    if (!Array.isArray(found) || !found.every((f) => typeof f?.filename === 'string')) throw new ReportError('Obsidian gave an answer Vestigo does not know. Update the Local REST API plugin');
    const byId = new Map(); const free = new Map(); const taken = new Set(); const theirs = new Set();
    const where = (id) => rows[0].names.where(id);
    for (const { filename, result } of found) {
      taken.add(filename.toLowerCase());
      const k = fold(filename.split('/').pop().replace(/\.md$/i, '')); const of = result === true ? 'nobody' : where(String(result));
      if (of === 'here') { if (!byId.has(String(result))) byId.set(String(result), filename); }
      else if (of === 'elsewhere') { if (filename.startsWith(inside)) theirs.add(k); }
      else if (!free.has(k)) free.set(k, filename);
    }
    return each(rows, async (r) => {
      const name = noteName(r.title);
      let path = byId.get(r.id);
      if (!path && theirs.has(fold(name))) return;
      if (!path && free.has(fold(name))) { path = free.get(fold(name)); free.delete(fold(name)); }
      // (with its size: a note is written over only when all of it was read)
      const read = async (p) => {
        const { status, data: note } = await ask(noteUrl(config, p), { method: 'GET', also: [404], headers: { Accept: 'application/vnd.olrapi.note+json' } });
        if (status === 404) return null;
        if (typeof note?.content !== 'string' || (!note.content && note.stat?.size !== 0)) throw new ReportError('Obsidian did not send all of a note, so it was left as it is');
        return note.content;
      };
      let text = path ? await read(path) : null;
      if (text === null) {
        // (a vault that just opened may not list every note yet, so a new note's place is looked at too)
        path = `${inside}${name}.md`;
        for (let n = 0; ; n++) {
          if (!taken.has(path.toLowerCase())) {
            text = await read(path);
            const of = text === null ? null : property(text, 'vestigo_id') || property(text, 'vestigo_link');
            if (!of || of === r.id || where(of) === 'gone') break;
            if (where(of) === 'elsewhere') return;
          }
          path = `${inside}${name} (${n ? n + 1 : r.props.released || 2}).md`;
        }
      }
      // (yours unless it holds an id of ours, for this game or for one that is gone)
      const mine = text !== null && !property(text, 'vestigo_id');
      taken.add(path.toLowerCase());
      // what the last send wrote and the game no longer has (a rating or a finish taken back)
      let before = {}; try { before = JSON.parse(r.was)[1] || {}; } catch { /* never sent */ }
      const gone = Object.keys(before).filter((k) => !(k in r.props));
      const next = withProperties(text ?? (r.props.cover ? `![|260](${r.props.cover})\n` : ''), { ...r.props, [mine ? 'vestigo_link' : 'vestigo_id']: r.id }, { mine, gone });
      if (next !== text) await ask(noteUrl(config, path), { method: 'PUT', headers: { 'Content-Type': 'text/markdown' }, raw: true, body: next });
    });
  },
  async test({ config, fetch }) {
    const r = await request(`${config.url}/`, { name: NAME, method: 'GET', headers: auth(config), fetch });
    if (r?.authenticated === false) throw new ReportError('Obsidian turned down the API key', { field: 'key' });
    if (r?.authenticated !== true) throw new ReportError('That address answered, but it is not Obsidian’s Local REST API plugin');
    return 'Obsidian answered. Your notes are ready to be sent.';
  },
};
