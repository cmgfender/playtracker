// News worth a message of its own: a milestone reached, a game at 100% (or its platinum), a sign-in
// about to end. Sent through the channel in Settings › Notifications (webhook.js), each once.
//
// Only what is new is news. An import, a first sync or a corrected date can add years of milestones
// at a time: what happened before alerts were turned on, or over a week ago, is never sent.
import { background } from '../util.js';
import { achievementOverview } from './achoverview.js';
import { milestones } from './milestones.js';
import { dataVersion, dayKey } from './stats.js';
import { destination, sendAlerts } from './webhook.js';

const MIN = 60_000;
const DAY = 86_400_000;
const FRESH = 7 * DAY; // how late news still is news (a server that was off, unlocks read a day later)
const SIGN_IN_AHEAD = 7 * DAY;
const KEEP = 500; // the news already told, newest last
const LINES = 8;

/** When an account's sign-in can no longer be renewed (PlayStation's refresh token), or null. */
export function signInEnds(a) {
  const t = Number(a.state?.refresh_expires_at);
  return a.state?.refresh_token && Number.isFinite(t) && t > 0 ? t : null;
}

/** What there is to tell since `since`: [{ key, type: milestone|completed|sign_in, text, … }], oldest kind first. */
export function newsSince(db, since, now = Date.now()) {
  const from = Math.max(since, now - FRESH);
  const out = [];
  // (a game you hid is never named outside Vestigo)
  const hidden = new Set(db.prepare('SELECT id FROM games WHERE hidden = 1').all().map((g) => g.id));
  for (const row of db.prepare("SELECT id, platform, name, state FROM accounts WHERE enabled = 1 AND state LIKE '%refresh_expires_at%'").all()) {
    let state; try { state = JSON.parse(row.state); } catch { continue; }
    const ends = signInEnds({ state });
    if (!ends || ends <= now || ends - now > SIGN_IN_AHEAD) continue;
    const day = new Date(ends).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
    out.push({ key: `sign_in:${row.id}:${ends}`, type: 'sign_in', account_id: row.id, platform: row.platform, ends_at: ends, text: `The sign-in for ${row.name || 'an account'} ends on ${day}. Renew it in Accounts to keep syncing.` });
  }
  for (const c of achievementOverview(db).completed) {
    if (!(c.completed_at >= from) || c.completed_at > now || hidden.has(c.game_id)) continue;
    out.push({ key: `completed:${c.game_id}`, type: 'completed', game_id: c.game_id, title: c.title, platform: c.platform, completed_at: c.completed_at,
      text: c.platinum ? `Platinum in ${c.title}` : `100% in ${c.title}: all ${c.total} achievement${c.total === 1 ? '' : 's'}` });
  }
  // (a milestone counts from the day it was reached on, so only one known to the day)
  const first = dayKey(from);
  for (const m of milestones(db, { now, limit: 5000 }).reached) {
    if (m.precision !== 'day' || m.basis === 'estimated' || m.day < first || hidden.has(m.game_id)) continue;
    out.push({ key: `milestone:${m.id}`, type: 'milestone', text: `Milestone: ${m.text}`, day: m.day, grade: m.grade, ...(m.game_id ? { game_id: m.game_id } : {}) });
  }
  return out;
}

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
        const told = newsSince(this.db, now, now).filter((x) => x.type !== 'sign_in').map((x) => x.key);
        this.settings.set({ alerts_state: { since: now, told } });
        return false;
      }
      const told = new Set(state.told);
      const fresh = newsSince(this.db, state.since, now).filter((x) => !told.has(x.key));
      const send = fresh.filter((x) => s[SETTING[x.type]]);
      if (send.length) {
        await this.send(to, send.map(({ key: _key, ...x }) => x), alertText(send));
        this.log?.info(`${send.length} alert${send.length === 1 ? '' : 's'} sent`);
      }
      // (a kind turned off is told all the same: turning it on later doesn't send last week's)
      if (fresh.length) this.settings.set({ alerts_state: { since: state.since, told: [...told, ...fresh.map((x) => x.key)].slice(-KEEP) } });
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
