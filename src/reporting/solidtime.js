// solidtime (solidtime.io), a time tracker, yours or theirs: each play session as a time entry.
//
//  - Each session goes once, two hours after it ended: until then a sync can still make it longer.
//  - solidtime keeps no id of ours, so what is there already is looked up first by its start and its
//    text. A send whose answer was lost never makes an entry twice.
import { ReportError, address, each, request } from './common.js';

const DAYS = 30;
const DAY = 86_400_000;
const SETTLED = 2 * 3_600_000;
const PAGE = 500; // the most entries it gives at once
const PAGES = 20;
const unknown = () => new ReportError('solidtime gave an answer Vestigo does not know');
const stamp = (t) => `${new Date(t).toISOString().slice(0, 19)}Z`;
const textOf = (title) => title.replace(/\s+/g, ' ').trim().slice(0, 500);

const ask = async (config, method, path, { fetch, body } = {}) => {
  const { status, data } = await request(`${config.url}/api/v1${path}`, { name: 'solidtime', method, body, fetch, also: [400, 422], headers: { Authorization: `Bearer ${config.token}` } });
  if (status < 400) return { data };
  if (data?.key === 'overlapping_time_entry') return { overlaps: true };
  throw new ReportError(`solidtime did not accept that${typeof data?.message === 'string' ? `: ${data.message.slice(0, 200).replace(/[.\s]+$/, '')}` : ''}`);
};

/** The organization the entries go in, and who you are in it. */
async function place(config, fetch) {
  const { data } = await ask(config, 'GET', '/users/me/memberships', { fetch });
  const all = data?.data;
  if (!Array.isArray(all) || !all.length || !all.every((m) => m?.id && m.organization?.id && typeof m.organization.name === 'string')) throw unknown();
  const fold = (s) => s.normalize('NFKC').trim().toLowerCase();
  const found = config.organization ? all.filter((m) => fold(m.organization.name) === fold(config.organization)) : all;
  if (found.length === 1) return { member: found[0].id, org: found[0].organization };
  const names = all.slice(0, 5).map((m) => m.organization.name.slice(0, 60)).join(', ');
  throw new ReportError(found.length ? `You are in more than one solidtime organization. Type which one to use: ${names}` : `You are in no solidtime organization with that name. You are in: ${names}`, { field: 'organization' });
}

export const solidtime = {
  id: 'solidtime',
  label: 'solidtime',
  about: 'Your play sessions as time entries, with the time each one started and ended, on your own solidtime server or on solidtime.io.',
  site: 'https://www.solidtime.io',
  onPhone: true,
  unit: 'session',
  fields: [
    { key: 'url', label: 'Your solidtime address', placeholder: 'https://app.solidtime.io', help: 'The address you open it at.' },
    { key: 'token', label: 'API token', secret: true, placeholder: '', help: 'Make one in solidtime, in your profile settings under API tokens. It stops working when it expires.' },
    { key: 'organization', label: 'Organization', optional: true, placeholder: '', help: 'Only if you are in more than one: the name of the one to use.' },
  ],
  notes: [
    'Only sessions with a known start and end are sent, from the last 30 days on. They are never billable.',
    'A session goes two hours after it ended, so one that is still growing is not cut short.',
    'A session you change or delete in Vestigo later is not changed in solidtime.',
    'If your organization forbids entries that overlap, a session that crosses one is left out.',
    'If you use Vestigo on your phone and on a server, turn this on in only one of them. Hidden games are left out.',
  ],

  check: (config) => ({ url: address(config.url, 'https://app.solidtime.io').replace(/\/api(?:\/v1)?$/, ''), token: String(config.token || '').trim().replace(/^Bearer\s+/i, ''), organization: String(config.organization || '').trim().slice(0, 200) }),
  where: (config) => `${new URL(config.url).host}${config.organization ? `, ${config.organization}` : ''}`,

  rows({ db }) {
    const now = Date.now();
    const all = db.prepare(`SELECT s.id, s.created_at, s.started_at, s.ended_at, s.minutes, g.title
      FROM sessions s JOIN entries e ON e.id = s.entry_id JOIN games g ON g.id = e.game_id
      WHERE s.kind = 'play' AND s.source <> 'inferred' AND s.started_at >= ? AND s.ended_at > s.started_at AND s.ended_at <= ? AND s.minutes >= 1
        AND e.excluded = 0 AND g.hidden = 0
      ORDER BY s.started_at, s.id`).all(now - DAYS * DAY, now - SETTLED);
    return { rows: all.map((s) => ({
      // (the id of a deleted session is used again, so its id alone is not enough)
      key: `${s.id}:${s.created_at}`, sig: String(s.started_at), once: true, title: s.title,
      // (played minutes, not the whole span: a pause in the middle is no play)
      start: s.started_at, end: Math.min(s.ended_at, s.started_at + Math.min(DAY, Math.round(s.minutes * 60_000))),
    })) };
  },

  gap: 350, // ms between entries: solidtime takes 200 requests a minute
  batch: 50,
  async send(rows, { config, fetch, memo = new Map() }) {
    if (!memo.has('place')) memo.set('place', await place(config, fetch));
    const { member, org } = memo.get('place');
    const path = `/organizations/${encodeURIComponent(org.id)}/time-entries`;
    const there = new Set();
    const [from, to] = [rows[0].start - 60_000, rows.at(-1).start + 60_000];
    for (let n = 0; ; n++) {
      if (n === PAGES) throw new ReportError('solidtime has too many entries in that time to look through');
      const { data } = await ask(config, 'GET', `${path}?${new URLSearchParams({ member_id: member, start: stamp(from), end: stamp(to), limit: String(PAGE), offset: String(n * PAGE) })}`, { fetch });
      const list = data?.data;
      if (!Array.isArray(list) || !list.every((x) => x && typeof x.start === 'string')) throw unknown();
      for (const x of list) there.add(`${Date.parse(x.start)} ${x.description ?? ''}`);
      if (list.length < PAGE) break;
    }
    const passed = new Set();
    const done = await each(rows, async (r) => {
      const description = textOf(r.title);
      if (there.has(`${Date.parse(stamp(r.start))} ${description}`)) return;
      if (solidtime.gap) await new Promise((ok) => setTimeout(ok, solidtime.gap));
      const { data, overlaps } = await ask(config, 'POST', path, { fetch, body: { member_id: member, start: stamp(r.start), end: stamp(r.end), description, billable: false } });
      if (overlaps) passed.add(r.key);
      else if (!data?.data?.id) throw unknown();
    });
    return done.map((key) => (passed.has(key) ? { key, passed: true } : key));
  },
  async test({ config, fetch }) {
    const { org } = await place(config, fetch);
    return `solidtime answered. Sessions go to “${org.name.slice(0, 80)}”.`;
  },
};
