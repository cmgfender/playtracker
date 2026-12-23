// Beeminder (beeminder.com): the hours you played each day, as datapoints on a goal of yours.
//
//  - One datapoint a day, which changes as the day goes on. Beeminder finds it again by its request id.
//  - Only the last 30 days, and only play Vestigo saw or you added: hours it had to estimate stay out.
import { ReportError, each, request } from './common.js';
import { dayKey } from '../services/stats.js';

const API = 'https://www.beeminder.com/api/v1';
const DAYS = 30;
const slug = (s) => (/^[A-Za-z0-9_-]{1,100}$/.test(s) ? s : null);

/** user and goal out of "https://www.beeminder.com/me/gaming", "me/gaming" or "beeminder.com/me/gaming/". */
export function goalOf(text) {
  const parts = String(text || '').trim().replace(/^https?:\/\//i, '').replace(/^(www\.)?beeminder\.com\//i, '').split(/[?#]/)[0].split('/').filter(Boolean);
  return parts.length === 2 && slug(parts[0]) && slug(parts[1]) ? parts.join('/') : null;
}
const goalPath = (config) => { const [user, goal] = config.goal.split('/'); return `${API}/users/${user}/goals/${goal}`; };

export const beeminder = {
  id: 'beeminder',
  label: 'Beeminder',
  about: 'A Beeminder goal gets the hours you played each day, whether you want to play more or less.',
  site: 'https://www.beeminder.com',
  onPhone: true,
  unit: 'day',
  fields: [
    { key: 'goal', label: 'Your goal', placeholder: 'https://www.beeminder.com/me/gaming', help: 'Open the goal on Beeminder and copy its address. Its datapoints are hours, so make a goal that counts hours and adds up a day.' },
    { key: 'token', label: 'Auth token', secret: true, placeholder: '', help: 'Signed in to Beeminder, open beeminder.com/api/v1/auth_token.json and copy the token.' },
  ],
  notes: [
    'Beeminder can charge you when a goal goes off track. Hours that arrive late, or not at all, count as they do for any other goal.',
    'A day is sent again when its hours change. A day that drops to nothing becomes 0.',
    'Only the last 30 days are sent, and only play with a known day. Estimated hours are left out.',
    'Datapoints you add by hand are left alone, and count on top.',
  ],

  check(config) {
    const goal = goalOf(config.goal);
    if (!goal) throw new ReportError('That is not a Beeminder goal. It looks like https://www.beeminder.com/me/gaming', { status: 400, field: 'goal' });
    return { goal, token: String(config.token || '').trim() };
  },
  where: (config) => config.goal,

  rows({ db }) {
    const from = new Date(); from.setDate(from.getDate() - DAYS + 1);
    const first = dayKey(from.getTime()); const today = dayKey(Date.now());
    const days = new Map(db.prepare(`SELECT p.day, SUM(p.minutes) m FROM play_days p JOIN games g ON g.id = p.game_id
      WHERE p.excluded = 0 AND g.hidden = 0 AND p.estimated = 0 AND p.day >= ? AND p.day <= ? GROUP BY p.day`).all(first, today).map((r) => [r.day, r.m]));
    // (a day sent before whose play was since removed)
    for (const { key } of db.prepare("SELECT key FROM reports_sent WHERE target IN ('beeminder', 'beeminder:trying') AND key >= ?").all(first)) if (!days.has(key)) days.set(key, 0);
    return { rows: [...days].sort(([a], [b]) => (a < b ? -1 : 1)).map(([day, m]) => { const hours = +(m / 60).toFixed(2); return { key: day, sig: String(hours), title: day, hours }; }) };
  },

  batch: 30,
  async send(rows, { config, fetch }) {
    return each(rows, async (r) => {
      const body = new URLSearchParams({ auth_token: config.token, value: String(r.hours), daystamp: r.key.replaceAll('-', ''), comment: 'Played, from Vestigo', requestid: `vestigo-${r.key}` });
      const { status, data } = await request(`${goalPath(config)}/datapoints.json`, { name: 'Beeminder', fetch, raw: true, body, also: [422], headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
      // (it says so when the very same datapoint is already there)
      if (status === 422 && !/duplicate/i.test(data)) throw new ReportError('Beeminder did not accept a datapoint. Check that the goal takes hours');
    });
  },
  async test({ config, fetch }) {
    const { status, data } = await request(`${goalPath(config)}.json?auth_token=${encodeURIComponent(config.token)}`, { name: 'Beeminder', method: 'GET', fetch, also: [404] });
    if (status === 404) throw new ReportError('Beeminder has no goal at that address', { field: 'goal' });
    if (typeof data?.slug !== 'string') throw new ReportError('Beeminder gave an answer Vestigo does not know');
    if (data.autodata && data.autodata !== 'api') throw new ReportError('That goal gets its data from another app. Pick one you add data to yourself', { field: 'goal' });
    return data.gunits && !/^(h|hrs?|hours?)$/i.test(data.gunits) ? `Beeminder answered. That goal counts ${String(data.gunits).slice(0, 40)}, and Vestigo sends hours.` : 'Beeminder answered. Your hours can be sent.';
  },
};
