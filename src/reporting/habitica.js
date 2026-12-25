// Habitica (habitica.com): ticks off a habit of yours when you play, or when you finish a game.
//
//  - A tick can't be taken back, so nothing from before it was turned on goes (fromNow), a day counts once,
//    and a tick whose answer never came is taken to be there.
//  - Habitica asks background tools for 30 seconds between two requests, and for the Habitica user ID of
//    whoever made the tool with each one. Without that ID (CREATOR) this is not offered at all.
import { ReportError, request } from './common.js';
import { finished } from './social.js';
import { dayKey } from '../services/stats.js';

/** The Habitica user ID of Vestigo's maker. Habitica writes to them when a tool causes trouble. */
export const CREATOR = '';
const API = 'https://habitica.com/api/v3';
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const DAYS = 7;
const plain = (s) => String(s ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
const finishes = finished('habitica');

async function ask(config, method, path, fetch, creator) {
  const { status, data } = await request(`${API}${path}`, { name: 'Habitica', method, fetch, also: [400, 401, 404], headers: { 'x-client': `${creator}-Vestigo`, 'x-api-user': config.user, 'x-api-key': config.token } });
  if (status === 401) throw new ReportError('Habitica turned down the sign-in', { field: 'token' });
  if (status >= 400) throw new ReportError('Habitica no longer has that habit', { field: 'habit' });
  if (data?.success !== true) throw new ReportError('Habitica gave an answer Vestigo does not know', { unsure: true });
  return data.data;
}
/** The habit by its name, as Habitica shows it. */
async function habit(config, fetch, creator) {
  const list = await ask(config, 'GET', '/tasks/user?type=habits', fetch, creator);
  if (!Array.isArray(list)) throw new ReportError('Habitica gave an answer Vestigo does not know');
  const found = list.filter((t) => t && typeof t.id === 'string' && plain(t.text) === plain(config.habit));
  if (!found.length) throw new ReportError(`Habitica has no habit called “${config.habit}”`, { field: 'habit' });
  if (found.length > 1) throw new ReportError(`You have ${found.length} habits called “${config.habit}”. Give one another name`, { field: 'habit' });
  if (!found[0].up) throw new ReportError('That habit has no plus. Turn it on in Habitica first', { field: 'habit' });
  return found[0];
}

/** A row for each day you played since it was turned on, a week back at most. */
function played({ db, all }) {
  const since = Number(db.prepare("SELECT sig FROM reports_sent WHERE target = 'habitica' AND key = 'since'").get()?.sig) || null;
  if (!since && !all) return { rows: [] };
  const from = new Date(); from.setDate(from.getDate() - DAYS);
  const first = [dayKey(from.getTime()), since && !all ? dayKey(since) : ''].sort().pop(); const today = dayKey(Date.now());
  const left = new Set(db.prepare("SELECT key, sig FROM reports_sent WHERE target = 'habitica:trying'").all().filter((r) => r.sig !== '{"no":1}').map((r) => r.key));
  const days = new Set(db.prepare(`SELECT DISTINCT p.day FROM play_days p JOIN games g ON g.id = p.game_id
    WHERE p.excluded = 0 AND g.hidden = 0 AND p.estimated = 0 AND p.day >= ? AND p.day <= ? ORDER BY p.day`).all(first, today).map((r) => r.day));
  if (all) days.add(today); // (turned on today: the ticks start tomorrow, whether you have played yet or not)
  return { rows: [...days].map((day) => ({ key: day, sig: JSON.stringify({ day, title: day, copies: [] }), once: true, title: day, left: left.has(day) || null })) };
}

export const habitica = {
  id: 'habitica',
  label: 'Habitica',
  about: 'A Habitica habit gets a plus for each day you play, or for each game you finish.',
  site: 'https://habitica.com',
  creator: CREATOR,
  onPhone: false, fromNow: true,
  unit: 'tick',
  every: 60_000,
  fields: [
    { key: 'user', label: 'User ID', placeholder: 'xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx', help: 'On habitica.com, open Settings › Site Data and copy your User ID.' },
    { key: 'token', label: 'API token', secret: true, placeholder: '', help: 'On the same page, choose Show API Token.' },
    { key: 'habit', label: 'Your habit', placeholder: 'Play a game', help: 'Its name, just as it is in Habitica. It needs a plus.' },
    { key: 'when', label: 'When it gets a plus', optional: true, options: [['play', 'Each day you play'], ['finish', 'Each game you finish']], help: 'One plus each time.' },
  ],
  notes: [
    'Only what happens after you turn this on. For days you play, that starts the next day.',
    'A day counts once, however much you play. Finished games count up to three a day.',
    'Estimated play and hidden games don’t count.',
    'Habitica asks apps to go slowly, so a plus can take a few minutes.',
    'If the connection drops just as a plus goes, Vestigo would rather miss it than give it twice.',
  ],

  check(config) {
    const user = String(config.user || '').trim(); const token = String(config.token || '').trim(); const when = config.when || 'play';
    if (!UUID.test(user)) throw new ReportError('That is not a Habitica User ID. It looks like 12345678-90ab-416b-cdef-1234567890ab', { status: 400, field: 'user' });
    if (!UUID.test(token)) throw new ReportError('That is not a Habitica API token. It looks like 12345678-90ab-416b-cdef-1234567890ab', { status: 400, field: 'token' });
    if (!['play', 'finish'].includes(when)) throw new ReportError('Choose each day you play or each game you finish', { status: 400, field: 'when' });
    return { user, token, habit: String(config.habit || '').trim().slice(0, 300), when };
  },
  where: (config) => `“${config.habit}”, ${config.when === 'play' ? 'each day you play' : 'each game you finish'}`,
  rows: (app) => (app.config?.when === 'finish' ? finishes(app) : played(app)),

  batch: 100,
  wait: () => new Promise((go) => { setTimeout(go, 30_000).unref?.(); }),
  async send(rows, { config, fetch, trying }) {
    const done = rows.filter((r) => r.left).map((r) => r.key); // (it may be there, and asking again could give it twice)
    const go = rows.filter((r) => !r.left);
    if (!go.length) return done;
    let id;
    try { ({ id } = await habit(config, fetch, this.creator)); } catch (err) { if (done.length) return done; throw err; }
    for (const r of go) {
      await this.wait();
      trying?.([{ key: r.key, sig: r.sig }]);
      try {
        await ask(config, 'POST', `/tasks/${encodeURIComponent(id)}/score/up`, fetch, this.creator);
      } catch (err) {
        if (!err.unsure && !err.page) trying?.([{ key: r.key, sig: '{"no":1}' }]);
        if (!done.length) throw err;
        break;
      }
      done.push(r.key);
    }
    return done;
  },
  async test({ config, fetch }) {
    await habit(config, fetch, this.creator);
    return config.when === 'play' ? 'Habitica answered. Your habit gets a plus each day you play, from tomorrow.' : 'Habitica answered. Your habit gets a plus for the next game you finish.';
  },
};
