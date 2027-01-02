import { steam } from './steam.js';
import { xbox } from './xbox.js';
import { psn } from './psn.js';
import { nintendo } from './nintendo.js';
import { retroachievements } from './retroachievements.js';
import { romm } from './romm.js';
import { gamevault } from './gamevault.js';
import { lichess } from './lichess.js';
import { guildwars2 } from './guildwars2.js';
import { questarr } from './questarr.js';
import { chesscom } from './chesscom.js';
import { activitywatch } from './activitywatch.js';
import { gamescrobbler } from './gamescrobbler.js';
import { tetrio } from './tetrio.js';
import { drop } from './drop.js';
import { gaseous } from './gaseous.js';
import { onlinego } from './onlinego.js';
import { homeassistant } from './homeassistant.js';
import { rescuetime } from './rescuetime.js';
import { zaparoo } from './zaparoo.js';
import { muos } from './muos.js';
import { lishogi } from './lishogi.js';
import { tachi } from './tachi.js';
import { bungie } from './bungie.js';
import { itch } from './itch.js';
import { gog, epic, pcgames } from './galaxy.js';
import { modelFor } from '../services/model.js';

// 'custom' accounts have no remote API: playtime is pushed to
// POST /api/v1/accounts/:id/report (Playnite, scripts, Switch spreadsheets, ...).
const custom = {
  id: 'custom',
  label: 'Custom / API push',
  fields: [
    { key: 'platform_label', label: 'Platform label', type: 'text', required: false, placeholder: 'Switch, Epic, GOG, Emulator…' },
    { key: 'last_played_meaning', label: 'Your last_played_at marks the session…', type: 'select', options: ['end', 'start'], required: false, help: 'Whether the last_played_at you push is when a session ended (default) or started.' },
  ],
  need: 'A script or tool that sends your totals',
  about: 'For Epic, GOG, emulators and anything else: send totals from a script or tool (Playnite, Home Assistant) and they become sessions too.',
  notes: 'Push lifetime playtime totals to this account via the API. Deltas between reports become sessions exactly like Steam/Xbox/PlayStation syncs. Include first/last played dates and play counts if your source has them - they are used to date history.',
  push: true,
  profile: {
    history: {
      update: 'on-report',
      last_played: 'end',
      first_played: true,
      play_count: true,
      recent: { days: 14, strict: false },
      complete_library: false, // a report may cover only some games
    },
    presence: { interval_sec: 120, sync_after_sec: null },
  },
  capabilities: {
    lifetime: 'playtime_minutes / playtime_hours you push',
    recent: 'recent_minutes + recent_days (optional)',
    last_played: 'last_played_at (optional)',
    first_played: 'first_played_at (optional)',
    play_count: 'play_count (optional)',
    per_device: 'device (optional)',
    presence: 'POST /api/v1/accounts/:id/presence (optional, e.g. from Home Assistant)',
    history_anchors: 'date_added, first/last played',
    rate_limit: 'None (local)',
    limitations: ['Only as accurate as what you push; report at least daily for daily sessions.'],
  },
  async fetchLibrary() {
    return { items: null };
  },
};

// (looked up by names a request sends: nothing but these)
export const providers = { __proto__: null, steam, xbox, psn, nintendo, retroachievements, romm, gamevault, lichess, guildwars2, questarr, chesscom, activitywatch, gamescrobbler, tetrio, drop, gaseous, onlinego, homeassistant, rescuetime, zaparoo, muos, lishogi, tachi, bungie, itch, gog, epic, pcgames, custom };

/** Every platform, or only those in `only` (the iPhone app can offer a subset; custom is always there). */
export function providerInfo(only = null, { onDevice = false } = {}) {
  return Object.values(providers).filter((p) => (!only || p.id === 'custom' || only.includes(p.id)) && !(onDevice && p.helper)).map((p) => ({
    id: p.id, label: p.label, fields: onDevice ? p.fields.filter((f) => !f.server_only) : p.fields, notes: p.notes, need: p.need || null, minutes: p.minutes || null, about: p.about || null, push: !!p.push, ...(p.helper ? { helper: p.helper } : {}), group: p.group || null, exact: !!p.exact, capabilities: p.capabilities,
    history_model: modelFor(p).describe(), history: p.profile?.history || null,
    presence_interval_sec: p.profile?.presence?.interval_sec || null, sync_after_session_sec: p.profile?.presence?.sync_after_sec || null,
    can_enrich: !!p.enrich,
    sign_in: !!p.signInUrl, // GET /api/v1/platforms/{id}/sign-in gives a sign-in link for its account form
    achievements: !!p.achievements, // achievements / trophies are read and kept for its titles
  }));
}
