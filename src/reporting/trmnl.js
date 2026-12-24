// TRMNL (trmnl.com), an e-ink display: your week, your streak and what you played last, for a private
// plugin of yours that shows it. docs/TRMNL.md has a layout to paste.
//
// One state each time, never a change to add up. TRMNL takes 12 an hour and 5 KB at once, so it goes
// every ten minutes at the most and stays well under that: five games, with their titles cut.
import { ReportError, address, request } from './common.js';
import { brief } from '../services/brief.js';
import { computeStreaks, lifetime, streakDays } from '../services/stats.js';

const MIN = 60_000;
const hours = (min) => +(min / 60).toFixed(1);
const cut = (s) => { const c = [...String(s).replace(/\s+/g, ' ').trim()]; return c.length > 60 ? `${c.slice(0, 59).join('').trimEnd()}…` : c.join(''); };

/** What is sent. */
export function display(db, { now = Date.now() } = {}) {
  const b = brief(db, { now });
  const recent = db.prepare(`SELECT g.title, MAX(p.day) day, (SELECT SUM(e.playtime_min) FROM entries e WHERE e.game_id = g.id AND e.excluded = 0 AND e.ext_id NOT LIKE 'assumed:%') total
    FROM play_days p JOIN games g ON g.id = p.game_id
    WHERE p.excluded = 0 AND p.estimated = 0 AND g.hidden = 0 GROUP BY g.id ORDER BY day DESC, SUM(p.minutes) DESC, g.id LIMIT 5`).all();
  return {
    today_hours: hours(b?.today.minutes || 0), week_hours: hours(b?.minutes || 0), usual_week_hours: b?.usual_week_minutes == null ? null : hours(b.usual_week_minutes),
    total_hours: Math.round(lifetime(db).total_minutes / 60), streak_days: computeStreaks(streakDays(db), now).current,
    days: (b?.days || []).map((d) => ({ day: d.day, hours: hours(d.minutes) })),
    recent: recent.map((r) => ({ title: cut(r.title), day: r.day, hours: hours(r.total || 0) })),
  };
}

async function ask(config, method, body, fetch) {
  const { status, data } = await request(config.url, { name: 'TRMNL', method, body, fetch, also: [403, 404, 422] });
  if (status === 403) throw new ReportError('TRMNL turned that down. A webhook needs a device with the Developer edition');
  if (status === 404) throw new ReportError('TRMNL does not know that webhook. Copy its address again', { field: 'url' });
  if (status === 422) throw new ReportError(`TRMNL did not accept that${typeof data?.message === 'string' ? `: ${data.message.slice(0, 200).replace(/[.\s]+$/, '')}` : ''}`);
  if (!data || typeof data !== 'object' || !('merge_variables' in data)) throw new ReportError('That address answered, but not as TRMNL does', { field: 'url' });
}

export const trmnl = {
  id: 'trmnl',
  label: 'TRMNL',
  about: 'Your TRMNL display shows your week, your streak and what you played last.',
  site: 'https://github.com/cmgfender/playtracker/blob/main/docs/TRMNL.md',
  onPhone: true,
  snapshot: true, // one state, not a list of games
  every: 10 * MIN,
  fields: [{ key: 'url', label: 'Webhook URL', secret: true, placeholder: 'https://trmnl.com/api/custom_plugins/...',
    help: 'In TRMNL, add a Private Plugin, choose the Webhook strategy and save it. The address then shows on its page. Anyone who has it can change what the display shows.' }],
  notes: [
    'The display needs TRMNL’s Developer edition.',
    'TRMNL shows nothing until the plugin has a layout. “About TRMNL” has one to paste.',
    'It gets your hours today, in the last 7 days and in all, your streak, and the last five games you played.',
    'It is sent every ten minutes at the most, and only when something changed. Your display shows it the next time it refreshes.',
    'Hidden games are never named. Their hours count in the totals, as they do here.',
    'Use the address from one place: a server or an iPhone, not both.',
  ],

  check(config) {
    const url = address(config.url);
    if (!/\/api\/custom_plugins\/[\w-]{6,100}$/.test(new URL(url).pathname)) throw new ReportError('A TRMNL webhook has /api/custom_plugins/ in it. Copy it from the plugin’s page', { status: 400, field: 'url' });
    return { url };
  },
  where: (config) => new URL(config.url).host,

  rows({ db }) { const state = display(db); return { rows: [{ key: 'state', sig: JSON.stringify(state), title: '', state }] }; },
  batch: 1,
  async send([row], { config, fetch }) { await ask(config, 'POST', { merge_variables: row.state }, fetch); return [row.key]; },
  async test({ config, fetch }) { await ask(config, 'GET', undefined, fetch); return 'TRMNL answered. Turn it on to start sending.'; },
};
