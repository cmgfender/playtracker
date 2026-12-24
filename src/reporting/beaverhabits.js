// Beaver Habits (beaverhabits.com), a habit tracker, yours or theirs: one habit is ticked on each day you played.
//
//  - Only the last 30 days, and only play Vestigo saw or you added: hours it had to estimate stay out.
//  - A day you ticked yourself is yours: it is noted as such, and never unticked.
import { ReportError, address, each, request } from './common.js';
import { dayKey } from '../services/stats.js';

const DAYS = 30;
const unknown = () => new ReportError('Beaver Habits gave an answer Vestigo does not know');
const ask = async (config, method, path, { fetch, body } = {}) => {
  const { status, data } = await request(`${config.url}/api/v1${path}`, { name: 'Beaver Habits', method, body, fetch, also: [404], headers: { Authorization: `Bearer ${config.token}` } });
  // (its own "not found" is JSON that says what; any other is a wrong address)
  if (status === 404 && typeof data?.detail !== 'string') throw new ReportError('Beaver Habits was not found at that address', { field: 'url' });
  return { status, data };
};

/** The habit with the name that was typed. */
async function habitOf(config, fetch) {
  const { status, data } = await ask(config, 'GET', '/habits', { fetch });
  const all = status === 404 && data.detail !== 'Not Found' ? [] : data; // (a new account has no list yet)
  if (!Array.isArray(all) || !all.every((h) => h?.id != null && typeof h.name === 'string')) throw unknown();
  const fold = (s) => s.normalize('NFKC').trim().toLowerCase();
  const found = all.filter((h) => fold(h.name) === fold(config.habit));
  if (found.length > 1) throw new ReportError(`Beaver Habits has ${found.length} habits with that name. Rename one of them`, { field: 'habit' });
  if (!found.length) throw new ReportError(`Beaver Habits has no habit with that name${all.length ? `. It has: ${all.slice(0, 5).map((h) => h.name.slice(0, 40)).join(', ')}` : ' yet. Add it there first'}`, { field: 'habit' });
  return found[0];
}

export const beaverhabits = {
  id: 'beaverhabits',
  label: 'Beaver Habits',
  about: 'A habit is ticked on each day you played, on your own Beaver Habits server or on beaverhabits.com.',
  site: 'https://github.com/daya0576/beaverhabits',
  onPhone: true,
  unit: 'day',
  fields: [
    { key: 'url', label: 'Your Beaver Habits address', placeholder: 'https://beaverhabits.com', help: 'The address you open it at.' },
    { key: 'token', label: 'API token', secret: true, placeholder: '', help: 'Make one in the settings of Beaver Habits.' },
    { key: 'habit', label: 'Habit', placeholder: 'Play a game', help: 'Its name, as it is in Beaver Habits. Add the habit there first.' },
  ],
  notes: [
    'Only the last 30 days are ticked, and only play with a known day. Estimated hours and hidden games are left out.',
    'A day whose play you remove in Vestigo is unticked again. A day you ticked yourself is left alone.',
    'A tick you take away is not put back.',
  ],

  check: (config) => ({ url: address(config.url).replace(/\/(?:gui|api\/v1)$/, ''), token: String(config.token || '').trim().replace(/^Bearer\s+/i, ''), habit: String(config.habit || '').trim().slice(0, 200) }),
  where: (config) => `${new URL(config.url).host}, ${config.habit}`,

  rows({ db }) {
    const from = new Date(); from.setDate(from.getDate() - DAYS + 1);
    const first = dayKey(from.getTime());
    const played = new Set(db.prepare(`SELECT p.day FROM play_days p JOIN games g ON g.id = p.game_id
      WHERE p.excluded = 0 AND g.hidden = 0 AND p.estimated = 0 AND p.day >= ? AND p.day <= ? GROUP BY p.day HAVING SUM(p.minutes) >= 1`).all(first, dayKey(Date.now())).map((r) => r.day));
    // sig: 'done' ticked by Vestigo, 'yours' already ticked there, 'undone' its play is gone
    const was = new Map(db.prepare("SELECT key, sig FROM reports_sent WHERE target = 'beaverhabits' AND key >= ?").all(first).map((r) => [r.key, r.sig]));
    // (one that left without an answer may be ticked, so it is looked at too)
    for (const { key } of db.prepare("SELECT key FROM reports_sent WHERE target = 'beaverhabits:trying' AND key >= ?").all(first)) if (!was.has(key)) was.set(key, null);
    return { rows: [...new Set([...played, ...was.keys()])].sort().map((day) => {
      const before = was.get(day) ?? null;
      return { key: day, title: day, was: before, sig: before === 'yours' ? 'yours' : played.has(day) ? 'done' : 'undone' };
    }) };
  },

  batch: 31,
  async send(rows, { config, fetch }) {
    const { id } = await habitOf(config, fetch);
    const path = `/habits/${encodeURIComponent(id)}/completions`;
    const { status, data } = await ask(config, 'GET', `${path}?${new URLSearchParams({ date_fmt: '%Y-%m-%d', date_start: rows[0].key, date_end: rows.at(-1).key, limit: '100' })}`, { fetch });
    if (status === 404 || !Array.isArray(data) || !data.every((d) => /^\d{4}-\d\d-\d\d$/.test(d))) throw unknown();
    const ticked = new Set(data); const settled = [];
    const done = new Set(await each(rows, async (r) => {
      if (r.sig === 'yours') return;
      const want = r.sig === 'done';
      if (r.was === r.sig) return; // (sent before: what you changed there since is yours)
      if (want === ticked.has(r.key)) { if (want && r.was === null) settled.push(r.key); return; }
      if (!want && r.was === null) return;
      const answer = await ask(config, 'POST', path, { fetch, body: { date: r.key, date_fmt: '%Y-%m-%d', done: want } });
      if (answer.status === 404 || answer.data?.done !== want) throw unknown();
    }));
    return rows.filter((r) => done.has(r.key)).map((r) => (settled.includes(r.key) ? { key: r.key, sig: 'yours' } : r.key));
  },
  async test({ config, fetch }) {
    const h = await habitOf(config, fetch);
    return `Beaver Habits answered. “${h.name.slice(0, 80)}” is ticked on days you play.`;
  },
};
