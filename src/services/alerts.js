// News worth a message of its own: a milestone reached, a game at 100% (or its platinum), a sign-in
// about to end. Sent through the channel in Settings › Notifications (webhook.js), each once.
//
// Only what is new is news. An import, a first sync or a corrected date can add years of milestones
// at a time: what happened before alerts were turned on, or over a week ago, is never sent.
import { background } from '../util.js';
import { finishes } from './achoverview.js';
import { milestones } from './milestones.js';
import { dataVersion, dayKey } from './stats.js';
import { destination, sendAlerts } from './webhook.js';
import { coversFrom } from './fluxercards.js';

const MIN = 60_000;
const DAY = 86_400_000;
const FRESH = 7 * DAY; // how late news still is news (a server that was off, unlocks read a day later)
const SIGN_IN_AHEAD = 7 * DAY;
const KEEP = 1000; // the news already told, newest last
const LINES = 8;

/** When an account's sign-in can no longer be renewed (PlayStation's refresh token), or null. */
export function signInEnds(a) {
  const t = Number(a.state?.refresh_expires_at);
  return a.state?.refresh_token && Number.isFinite(t) && t > 0 ? t : null;
}

/** What there is to tell since `since`: [{ key, also? (another name for the same news), type: milestone|completed|sign_in, text, … }], oldest kind first. */
export function newsSince(db, since, now = Date.now()) {
  const from = Math.max(since, now - FRESH);
  const out = [];
  // (a game you hid is never named outside Vestigo)
  const games = db.prepare('SELECT id, hidden, created_at FROM games').all();
  const hidden = new Set(games.filter((g) => g.hidden).map((g) => g.id));
  // (a game's number can go to another game once it was merged away or deleted: remembered with its date)
  const added = new Map(games.map((g) => [g.id, g.created_at]));
  const gameKey = (id) => `${id}@${added.get(id)}`;
  for (const row of db.prepare("SELECT id, platform, name, state FROM accounts WHERE enabled = 1 AND state LIKE '%refresh_expires_at%'").all()) {
    let state; try { state = JSON.parse(row.state); } catch { continue; }
    const ends = signInEnds({ state });
    if (!ends || ends <= now || ends - now > SIGN_IN_AHEAD) continue;
    const day = new Date(ends).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
    out.push({ key: `sign_in:${row.id}:${ends}`, type: 'sign_in', account_id: row.id, platform: row.platform, ends_at: ends, text: `The sign-in for ${row.name || 'an account'} ends on ${day}. Renew it in Accounts to keep syncing.` });
  }
  for (const c of finishes(db)) {
    if (!(c.completed_at >= from) || c.completed_at > now || hidden.has(c.game_id)) continue;
    const whose = c.account_label ? ` (${c.account_label})` : '';
    // (also: the same finish under another game, once two records are merged)
    out.push({ key: `completed:${gameKey(c.game_id)}${c.account_label ? `:${c.account_id}` : ''}`, also: `finish:${c.platform}:${c.completed_at}:${c.total}`, type: 'completed', game_id: c.game_id, title: c.title, platform: c.platform, completed_at: c.completed_at,
      text: c.platinum ? `Platinum in ${c.title}${whose}` : `100% in ${c.title}${whose}: all ${c.total} achievement${c.total === 1 ? '' : 's'}` });
  }
  // (a milestone counts from the day it was reached on, so only one known to the day)
  const first = dayKey(from);
  for (const m of milestones(db, { now, limit: 5000, named: true }).reached) {
    if (m.precision !== 'day' || m.basis === 'estimated' || m.day < first) continue;
    // (only hours in one game are told game by game; the rest are the library's, reached once whatever
    // game is named after a merge or a correction)
    const id = m.kind === 'game_hours' ? `${m.kind}:${m.value}:${gameKey(m.game_id)}` : m.game_id ? `${m.kind}:${m.value}` : m.id;
    out.push({ key: `milestone:${id}`, type: 'milestone', text: `Milestone: ${m.text}`, day: m.day, grade: m.grade, ...(m.game_id ? { game_id: m.game_id } : {}) });
  }
  return out;
}

/** What a piece of news is remembered by. */
const names = (x) => (x.also ? [x.key, x.also] : [x.key]);

/** The setting that turns each kind on. */
const SETTING = { milestone: 'alert_milestones', completed: 'alert_completed', sign_in: 'alert_sign_in' };

export class Alerts {
  constructor({ db, settings, log, send = sendAlerts }) {
    Object.assign(this, { db, settings, log, send, failures: 0, retryAt: 0, seen: null, day: null });
  }

  async tick(now = Date.now()) {
    const s = this.settings.all();
    const to = destination(s);
    const on = to && Object.values(SETTING).some((k) => s[k]);
    if (!on) {
      if (s.alerts_state) this.settings.set({ alerts_state: null }); // turned on again, it starts from then
      return false;
    }
    if (this.busy || now < this.retryAt) return false;
    // (worked out again only when the library changed, or on a new day)
    const version = dataVersion(this.db); const day = dayKey(now);
    if (this.seen === version && this.day === day) return false;
    this.busy = true;
    try {
      const state = s.alerts_state;
      if (!state) {
        // turned on now: what today already reached is not news. A sign-in about to end still is
        const told = newsSince(this.db, now, now).filter((x) => x.type !== 'sign_in').flatMap(names);
        this.settings.set({ alerts_state: { since: now, told } });
        return false;
      }
      const told = new Set(state.told);
      const fresh = newsSince(this.db, state.since, now).filter((x) => !names(x).some((k) => told.has(k)));
      const send = fresh.filter((x) => s[SETTING[x.type]]);
      if (send.length) {
        await this.send(to, send.map(({ key: _key, also: _also, ...x }) => x), alertText(send), coversFrom(this.db));
        this.log?.info(`${send.length} alert${send.length === 1 ? '' : 's'} sent`);
      }
      // (a kind turned off is told all the same: turning it on later doesn't send last week's)
      if (fresh.length) this.settings.set({ alerts_state: { since: state.since, told: [...told, ...fresh.flatMap(names)].slice(-KEEP) } });
      this.failures = 0;
      this.seen = dataVersion(this.db); this.day = day;
      return send.length > 0;
    } catch (err) {
      this.failures++;
      this.retryAt = now + Math.min(60, 5 * 2 ** (this.failures - 1)) * MIN;
      this.log?.warn(`Alert not sent: ${err.message}`);
      return false;
    } finally {
      this.busy = false;
    }
  }

  start() {
    this.timer = setInterval(() => background(this.tick(), this.log, 'Alerts'), MIN);
    this.timer.unref?.();
  }

  stop() { clearInterval(this.timer); }
}

/** One message for everything new. */
export function alertText(items) {
  const lines = items.slice(0, LINES).map((x) => x.text);
  if (items.length > LINES) lines.push(`and ${items.length - LINES} more`);
  return lines.join('\n');
}
