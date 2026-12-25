// Home Assistant, through the Vestigo integration (installed with HACS): one small picture of now,
// sent to the private webhook link the integration makes. Home Assistant turns it into sensors.
//
// It gets the whole state each time, never a change to add up, so a send that is lost or repeated
// does no harm. While a game is on it goes again every ten minutes, and it says how long "playing"
// may be believed: a phone put away in the middle of a game can't leave Home Assistant thinking
// it is still being played.
import { ReportError, address, hostOf, request } from './common.js';
import { libraryId } from './library.js';
import { homeState } from '../services/homeassistant.js';

const AGAIN = 10 * 60_000; // how often it goes again while a game is on

/** What is sent. */
export const snapshot = (db, opts) => homeState(db, opts);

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
    help: 'In HACS, add github.com/cmgfender/vestigo-homeassistant as a custom repository and install Vestigo. Then add it under Settings › Devices & services, choose the private link, and copy it here.' }],
  notes: [
    'Home Assistant gets the games being played now, your hours, your streak, the last game you played, what to play next, your next release, new trophies and finished games, and whether each account still syncs.',
    'Hidden games are never named. Their hours count in the totals, as they do here.',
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

  rows({ db, settings, playing = () => [], runtime, now = Date.now() }) {
    const id = settings ? libraryId(settings) : null;
    const state = snapshot(db, { playing: playing(), from: runtime === 'ios' ? 'iphone' : 'server', weekStartsOn: settings?.get('week_starts_on') ?? 1, id, now });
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
