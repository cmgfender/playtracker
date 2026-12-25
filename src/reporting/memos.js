// Memos (usememos.com), a notes server of your own: a short private note for each day you played.
//
//  - A day goes once it is over, so its note is written once. When its play changes later (a sync that
//    came late, something you fixed), the note is changed with it.
//  - A note has a fixed ID, made from this library and the day, so a send cut off halfway never makes two.
//  - What you add to a note stays: only the lines Vestigo wrote are replaced. When you changed those, the
//    note is yours, and is left as it is.
import { ReportError, address, each, request } from './common.js';
import { gameNames } from './library.js';
import { dayKey } from '../services/stats.js';

const DAYS = 30;
const MOST = 50; // games named in one note
const unknown = () => new ReportError('Memos gave an answer Vestigo does not know');

const length = (minutes) => { const m = Math.round(minutes); return m < 60 ? `${m}m` : m % 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m / 60}h`; };
/** A title as Markdown that shows as typed, and can't start a tag. */
const plain = (s) => String(s).replace(/\s+/g, ' ').trim().slice(0, 200).replace(/[\\`*_[\]<>#~|$]/g, '\\$&');

/** What the note of a day says. */
export function noteOf({ games, finished }) {
  const total = games.reduce((n, g) => n + g.minutes, 0);
  const lines = games.slice(0, MOST).map((g) => `- ${plain(g.title)}: ${length(g.minutes)}`);
  if (games.length > MOST) lines.push(`- ${games.length - MOST} more`);
  return [
    ...(games.length ? [`Played for ${length(total)}.`, '', ...lines] : []),
    ...(finished.length ? [...(games.length ? [''] : []), ...finished.map((t) => `Finished ${plain(t)}.`)] : []),
  ].join('\n');
}

/** A note nobody wrote in: all of it is as noteOf writes it. */
const UNTOUCHED = /^(?:Nothing played\.|Played for [\dhm ]+\.\n\n- [^\n]+(?:\n- [^\n]+)*(?:\n+Finished [^\n]+\.)*|Finished [^\n]+\.(?:\nFinished [^\n]+\.)*)(?:\n\n#\S+)?$/;

/** Asks Memos, at /api/v1 or, from the versions that moved it, at /api. */
function client(config, fetch, memo = new Map()) {
  const go = (root, method, path, body, also) => request(`${config.url}${root}${path}`, { name: 'Memos', method, body, fetch, also: [401, 403, ...also], headers: { Authorization: `Bearer ${config.token}` } });
  return async function ask(method, path, body, also = []) {
    if (!memo.has('root')) {
      for (const root of ['/api/v1', '/api']) {
        const { status, data } = await go(root, 'GET', '/auth/me', undefined, [404, 410]);
        if (status === 401 || status === 403) throw new ReportError('Memos turned down the access token', { field: 'token' });
        if (status === 404 || status === 410) continue; // (410: versions that dropped the old address say so)
        if (typeof (data?.user ?? data)?.name !== 'string') throw unknown();
        memo.set('root', root); break;
      }
      if (!memo.has('root')) throw new ReportError('Memos was not found at that address. It needs version 0.26 or newer', { field: 'url' });
    }
    const { status, data } = await go(memo.get('root'), method, path, body, also);
    if (status === 401) throw new ReportError('Memos turned down the access token', { field: 'token' });
    if (status === 403 && !also.includes(403)) throw new ReportError('Memos does not let that token do this');
    return { status, data };
  };
}

export const memos = {
  id: 'memos',
  label: 'Memos',
  about: 'Your own Memos server gets a short private note for each day you played: which games, for how long, and what you finished.',
  site: 'https://usememos.com',
  onPhone: true,
  unit: 'day',
  fields: [
    { key: 'url', label: 'Your Memos address', placeholder: 'http://192.168.1.20:5230' },
    { key: 'token', label: 'Access token', secret: true, placeholder: 'memos_pat_...', help: 'In Memos, open Settings › My Account and create one under Access Tokens.' },
    { key: 'tag', label: 'Tag', optional: true, placeholder: 'gaming', help: 'Added to each note, so you can find them all.' },
  ],
  notes: [
    'A day’s note is written once the day is over. The first time, the last 30 days are written.',
    'Notes are private, and dated to the day itself.',
    'You can write in a note. Only the lines Vestigo wrote are changed when that day’s play changes, and not when you edited them.',
    'A note you delete is not made again unless that day’s play changes.',
    'Hidden games and estimated hours are left out.',
  ],

  check(config) {
    const tag = String(config.tag || '').trim().replace(/^#/, '');
    if (tag && !/^[\p{L}\p{N}_/-]{1,60}$/u.test(tag)) throw new ReportError('Use one plain tag, such as gaming', { status: 400, field: 'tag' });
    return { url: address(config.url), token: String(config.token || '').replace(/^Bearer\s+/i, ''), tag };
  },
  where: (config) => new URL(config.url).host,

  rows({ db, settings, config }) {
    const from = new Date(); from.setDate(from.getDate() - DAYS);
    const first = dayKey(from.getTime()); const today = dayKey(Date.now());
    const days = new Map();
    const at = (day) => { if (!days.has(day)) days.set(day, { games: [], finished: [] }); return days.get(day); };
    for (const r of db.prepare(`SELECT p.day, g.title, SUM(p.minutes) m FROM play_days p JOIN games g ON g.id = p.game_id
      WHERE p.excluded = 0 AND g.hidden = 0 AND p.estimated = 0 AND p.day >= ? AND p.day < ? GROUP BY p.day, g.id HAVING m >= 1 ORDER BY m DESC, g.title COLLATE NOCASE`).all(first, today)) at(r.day).games.push({ title: r.title, minutes: r.m });
    for (const r of db.prepare(`SELECT title, COALESCE(completed_on, beaten_on) day FROM games WHERE hidden = 0 AND status IN ('beaten', 'completed')
      AND length(COALESCE(completed_on, beaten_on)) = 10 AND COALESCE(completed_on, beaten_on) >= ? AND COALESCE(completed_on, beaten_on) < ? ORDER BY title COLLATE NOCASE`).all(first, today)) at(r.day).finished.push(r.title);
    const sent = new Map(db.prepare("SELECT key, sig FROM reports_sent WHERE target = 'memos'").all().map((r) => [r.key, r.sig]));
    // (a day written before whose play was since removed)
    for (const key of sent.keys()) if (key >= first && !days.has(key)) days.set(key, { games: [], finished: [] });
    const lib = gameNames({ db, settings }).library;
    const tag = config?.tag ? `\n\n#${config.tag}` : '';
    return { rows: [...days].sort(([a], [b]) => (a < b ? -1 : 1)).map(([day, d]) => ({
      key: day, sig: noteOf(d) || 'Nothing played.', title: day, tag, was: sent.get(day) ?? null, id: `vestigo-${lib}-${day}`,
    })) };
  },

  batch: 40,
  async send(rows, { config, fetch, memo }) {
    const ask = client(config, fetch, memo);
    const make = async (r) => {
      const { status, data } = await ask('POST', `/memos?memoId=${r.id}`, { content: r.sig + r.tag, visibility: 'PRIVATE', state: 'NORMAL', createTime: new Date(`${r.key}T23:59:00`).toISOString() }, [409]);
      if (status !== 409 && typeof data?.name !== 'string') throw unknown();
      return status !== 409;
    };
    return each(rows, async (r) => {
      if (r.was == null && await make(r)) return;
      const { status, data } = await ask('GET', `/memos/${r.id}`, undefined, [404]);
      if (status === 404) { // (deleted there, and its play changed since)
        if (r.was == null || !await make(r)) throw unknown();
        return;
      }
      if (typeof data?.content !== 'string') throw unknown();
      // (what was sent is not known when an earlier answer was lost: then only a note nobody wrote in is changed)
      const content = r.was != null && data.content.includes(r.was) ? data.content.replace(r.was, () => r.sig)
        : r.was == null && UNTOUCHED.test(data.content) ? r.sig + r.tag : data.content;
      if (content !== data.content) await ask('PATCH', `/memos/${r.id}?updateMask=content`, { name: `memos/${r.id}`, content });
    });
  },
  async test({ config, fetch }) {
    await client(config, fetch)('GET', '/auth/me');
    return 'Memos answered. Each day’s note is written once the day is over.';
  },
};
