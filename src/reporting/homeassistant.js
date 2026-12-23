// Home Assistant, through the Vestigo integration (installed with HACS): one small picture of now,
// sent to the private webhook link the integration makes. Home Assistant turns it into sensors.
//
// It gets the whole state each time, never a change to add up, so a send that is lost or repeated
// does no harm. While a game is on it goes again every ten minutes, and it says how long "playing"
// may be believed: a phone put away in the middle of a game can't leave Home Assistant thinking
// it is still being played.
import { ReportError, address, hostOf, request } from './common.js';
import { brief } from '../services/brief.js';
import { computeStreaks, dayKey, lifetime, streakDays } from '../services/stats.js';
import { widgetCover } from '../services/glance.js';
import { providers } from '../providers/index.js';

const MIN = 60_000;
const AGAIN = 10 * MIN;    // how often it goes again while a game is on
const BELIEVED = 25 * 60;  // seconds a "playing" stands without being repeated

/** What is sent. */
export function snapshot(db, { playing = [], from = 'server', now = Date.now() } = {}) {
  const game = db.prepare('SELECT g.hidden, g.cover_url, m.cover_image FROM games g LEFT JOIN game_meta m ON m.game_id = g.id WHERE g.id = ?');
  const on = [];
  for (const p of playing) {
    const g = p.game_id == null ? null : game.get(p.game_id);
    if (g?.hidden) continue; // hidden games are nobody else's business
    on.push({ title: p.title, platform: providers[p.platform]?.label || p.platform, since: new Date(p.started_at).toISOString(), cover: g ? widgetCover(g.cover_url, g.cover_image) : null });
  }
  const b = brief(db, { now });
  const last = db.prepare(`SELECT g.title, MAX(p.day) day FROM play_days p JOIN games g ON g.id = p.game_id
    WHERE p.excluded = 0 AND p.estimated = 0 AND g.hidden = 0 GROUP BY g.id ORDER BY day DESC, SUM(p.minutes) DESC LIMIT 1`).get();
  return {
    v: 1, from, day: dayKey(now),
    playing: on, playing_seconds: BELIEVED,
    today_minutes: b?.today.minutes || 0, week_minutes: b?.minutes || 0, usual_week_minutes: b?.usual_week_minutes ?? null,
    total_minutes: Math.round(lifetime(db).total_minutes), streak_days: computeStreaks(streakDays(db), now).current,
    last_played: last ? { title: last.title, day: last.day } : null,
  };
}

/** Our integration says so in its answer. Home Assistant itself answers "fine" to any webhook, also a wrong one. */
async function post(config, body, fetch) {
  const answer = await request(config.url, { name: 'Home Assistant', fetch, body });
  if (answer?.vestigo !== true) throw new ReportError(`${hostOf(config.url)} answered, but not the Vestigo integration. Check that it is added in Home Assistant, and copy its link again`, { field: 'url' });
}

export const homeassistant = {
  id: 'homeassistant',
  label: 'Home Assistant',
  about: 'See what you are playing and your hours in Home Assistant, and use them in automations: dim the lights when a game starts.',
  site: 'https://www.home-assistant.io',
  onPhone: true,
  snapshot: true, // one state, not a list of games
  live: true,     // also goes when a game starts or stops
  fields: [{ key: 'url', label: 'Your Home Assistant link', secret: true, placeholder: 'http://homeassistant.local:8123/api/webhook/...',
    help: 'In HACS, add github.com/cmgfender/vestigo-homeassistant as a custom repository and install Vestigo. Then add it under Settings › Devices & services, and copy the link it shows.' }],
  notes: [
    'Home Assistant gets the games being played now, your hours today, in the last 7 days and in all, your streak, and the last game you played.',
    'Hidden games are never sent as being played or last played. Their hours count in the totals, as they do here.',
    'From the iPhone it is sent while the app is open and when iOS lets it refresh in the background. A game counts as over after 25 minutes without news.',
    'Use the link from one place: a server or an iPhone, not both. The last one to send wins.',
  ],

  check(config) {
    const url = address(config.url);
    const u = new URL(url);
    if (!/\/api\/webhook\/[^/]+$/.test(u.pathname) && !(u.hostname === 'hooks.nabu.casa' && u.pathname.length > 1)) throw new ReportError('A Home Assistant link has /api/webhook/ in it. Copy it from the Vestigo integration again', { status: 400, field: 'url' });
    return { url };
  },
  where: (config) => new URL(config.url).host,

  rows({ db, playing = () => [], runtime, now = Date.now() }) {
    const state = snapshot(db, { playing: playing(), from: runtime === 'ios' ? 'iphone' : 'server', now });
    const again = state.playing.length ? Math.floor(now / AGAIN) : 0;
    return { rows: [{ key: 'state', sig: JSON.stringify([state, again]), title: '', state }] };
  },
  batch: 1,
  async send([row], { config, fetch }) {
    await post(config, row.state, fetch);
    return [row.key];
  },
  async test({ config, fetch }) {
    await post(config, { v: 1, test: true }, fetch);
    return 'Home Assistant is connected. Turn it on to start sending.';
  },
};
