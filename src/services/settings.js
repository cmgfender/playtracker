import { BRAND } from '../brand.js';
import { destination, kindOfWebhook, shownAddress } from './webhook.js';
import { discordLink } from './discord.js';
import { fluxerLink } from './fluxer.js';
import { INFO_KINDS } from './show.js';

export const DEFAULT_SETTINGS = {
  // Sync schedule: 'hourly' | 'daily' | 'weekly' | 'monthly' | 'days' | 'hours' | 'off'
  schedule_mode: 'daily',
  schedule_every: 2,          // N for 'days' / 'hours'
  schedule_time: '04:00',     // local time of day for daily/weekly/monthly/days
  schedule_weekday: 1,        // 0=Sun .. 6=Sat for weekly
  schedule_monthday: 1,       // 1..28 for monthly

  // Session detection
  min_session_minutes: 2,     // ignore deltas smaller than this (noise)
  max_overage_minutes: 15,    // tolerance before a delta larger than wall-clock time is split into baseline
  use_recent_on_import: true, // Steam's playtime_2weeks becomes a real session on first import
  auto_merge_titles: true,    // group same-title games across platforms automatically
  week_starts_on: 1,          // 0=Sun, 1=Mon
  stats_estimates: 'include', // charts include inferred pre-tracking history (flagged) - 'include' | 'exclude'
  history_max_day_minutes: 720,      // inferred history: max minutes per day across all games
  history_max_game_day_minutes: 600, // inferred history: max minutes per day for one game
  history_learn: true,               // learn this player's play pattern from fully tracked games to date history
  assumed_hours: false,              // estimate hours for games a platform reports no playtime for (Xbox 360, PS3): services/assumed.js

  // Notifications
  webhook_kind: 'webhook',    // 'webhook' (Slack, any address) | 'ntfy' | 'gotify' | 'telegram' | 'apprise' | 'discord' | 'fluxer'
  webhook_url: '',            // the webhook, the ntfy topic's address, the Gotify server, Apprise's /notify/ address with its key
  webhook_token: '',          // ntfy access token (optional), Gotify app token, Telegram bot token, Apprise login (optional, name:password); never sent to the browser
  webhook_chat: '',           // Telegram chat id, Apprise tag (optional)
  webhook_on: 'sessions',     // 'sessions' | 'always' | 'errors'
  alert_milestones: true,     // a message for a milestone, a game at 100% and a sign-in about to end (services/alerts.js)
  alert_completed: true,
  alert_sign_in: true,
  weekly_summary: true,       // last week's summary through the webhook, on the first day of the week (week_starts_on)
  weekly_summary_time: '09:00',

  // Game metadata from IGDB (optional): a Twitch app's client id and secret (dev.twitch.tv/console/apps)
  igdb_client_id: '',
  igdb_client_secret: '',    // never sent to the browser (igdb_secret_set says whether there is one)
  igdb_enabled: true,
  steam_reviews: true,       // the share of Steam's players who recommend a game: services/steamreviews.js
  igdb_wikidata: false,      // games IGDB has no match for are looked for through Wikidata too

  // Yamtrack (services/yamtrack.js): your server, and a send of your games to it after each sync
  yamtrack_url: '',
  yamtrack_username: '',
  yamtrack_password: '',     // never sent to the browser (yamtrack_password_set says whether there is one)
  yamtrack_auto: false,

  gametrack_username: '',    // your public GameTrack profile, read for finishes and ratings (services/gametrackprofile.js)

  // Automatic backups to <data>/backups (or VESTIGO_BACKUP_DIR)
  backup_mode: 'daily',       // 'daily' | 'weekly' (on week_starts_on) | 'off'
  backup_time: '03:30',
  fixes_keep: 200,
  fixes_days: 120,
  library_check: 'always',    // the library file is checked for damage: 'always' (each time it is opened) | 'weekly' (services/filecheck.js)
  backup_keep: 7,             // scheduled backups kept (1..90); the oldest beyond this are removed

  // UI (stored server-side so every device gets the same look)
  theme: 'auto',              // 'auto' (follows the device's light or dark mode) | 'dark' | 'black' (OLED) | 'light'
  accent: BRAND.accent,       // the brand's default; the UI reads a stored #7c5cff (Vestigo's old default) as this
  default_library_sort: 'recent',
  ui_density: 'comfortable',  // 'comfortable' | 'compact'
  cover_size: 'm',            // library grid: 's' | 'm' | 'l'
  cover_titles: 'auto',       // title on covers: 'auto' (only without art) | 'always' | 'never'
  library_view: 'grid',       // 'grid' | 'list'
  library_hide_unplayed: false,
  library_views: '',          // the Library's saved views, as JSON: [{ name, q (the page's own query) }]
  time_format: 'hm',          // 'hm' (1h 5m) | 'decimal' (1.1h)
  currency: 'USD',            // what prices you type are in (ISO 4217: USD, EUR, GBP, ...)
  start_page: 'home',         // 'home' | 'library' | 'sessions' | 'stats'
  // home sections in order; a leading '-' hides one
  dashboard_layout: 'live,suggest,almost,week,facts,jump,recap,top,recent,-kpis,-chart,-accounts,-heatmap,-backlog',
  hide_info: '',              // kinds of information not shown, comma separated: services/show.js
};

/** How things look: what "Back to defaults" in Settings may put back. (Not the currency or the week's first day: they say where you live.) */
const DISPLAY_KEYS = ['theme', 'accent', 'ui_density', 'time_format', 'start_page', 'library_view', 'cover_size', 'cover_titles', 'default_library_sort', 'library_hide_unplayed', 'dashboard_layout'];

export const DASHBOARD_SECTIONS = ['kpis', 'live', 'facts', 'jump', 'suggest', 'recap', 'chart', 'top', 'recent', 'accounts', 'heatmap', 'backlog', 'almost', 'week'];
// Home's layout before Today, as saved before the Today sections existed (Customize saved without
// changes): a layout that is still exactly it follows the new default
const OLD_DEFAULT_LAYOUT = 'kpis,live,facts,jump,suggest,recap,chart,top,recent,accounts,-heatmap,-backlog';
const ENUMS = {
  theme: ['dark', 'black', 'light', 'auto'],
  ui_density: ['comfortable', 'compact'],
  cover_size: ['s', 'm', 'l'],
  cover_titles: ['auto', 'always', 'never'],
  library_view: ['grid', 'list'],
  time_format: ['hm', 'decimal'],
  start_page: ['home', 'library', 'sessions', 'stats'],
  default_library_sort: ['recent', 'trending', 'playtime', 'title', 'added', 'rating', 'reviews'],
  stats_estimates: ['include', 'exclude'],
  webhook_kind: ['webhook', 'ntfy', 'gotify', 'telegram', 'apprise', 'discord', 'fluxer'],
  webhook_on: ['sessions', 'always', 'errors'],
  backup_mode: ['daily', 'weekly', 'off'],
  library_check: ['always', 'weekly'],
};
const BOOLS = new Map([[true, true], ['true', true], [1, true], ['1', true], [false, false], ['false', false], [0, false], ['0', false]]);

export class Settings {
  /** defaults: where this runtime starts differently (the iPhone: no daily backups, see server.js). */
  constructor(db, defaults = null) {
    this.db = db;
    this.defaults = defaults;
    this.cache = null;
  }

  all() {
    if (!this.cache) {
      const out = { ...DEFAULT_SETTINGS, ...this.defaults };
      for (const row of this.db.prepare('SELECT key, value FROM settings').all()) {
        try { out[row.key] = JSON.parse(row.value); } catch { out[row.key] = row.value; }
      }
      if (out.dashboard_layout === OLD_DEFAULT_LAYOUT) out.dashboard_layout = DEFAULT_SETTINGS.dashboard_layout;
      // (one saved as a plain webhook, before each had its own choice)
      if (out.webhook_kind === 'webhook' && out.webhook_url) out.webhook_kind = kindOfWebhook(out.webhook_url);
      this.cache = out;
    }
    return { ...this.cache };
  }

  get(key) {
    return this.all()[key];
  }

  /** What each display setting starts as here. */
  displayDefaults() {
    const start = { ...DEFAULT_SETTINGS, ...this.defaults };
    return Object.fromEntries(DISPLAY_KEYS.map((k) => [k, start[k]]));
  }

  set(patch) {
    const stmt = this.db.prepare('INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
    for (const [k, v] of Object.entries(patch)) stmt.run(k, JSON.stringify(v));
    this.cache = null;
    return this.all();
  }

  // Settings safe to send to the browser (no secrets).
  public() {
    const s = this.all();
    delete s.capture_links_v1;
    delete s.password_hash;
    delete s.history_style; // learned data, not a setting
    delete s.weekly_summary_sent; // the last week summarized
    delete s.title_rules; // bookkeeping (db.js titleRules)
    delete s.values_checked; // (db.js impossibleValues)
    delete s.old_times_fixed; // (services/old-times.js)
    delete s.pages_joined; // (services/join-pages.js)
    delete s.memories_spread; // (services/memory-spread.js)
    delete s.last_account_id;
    delete s.retired_change_id;
    delete s.overwatch_stats;
    delete s.accounts_folded; // bookkeeping (accountmerge.js)
    delete s.weekly_summary_sent_at;
    s.webhook_token_set = !!s.webhook_token;
    s.webhook_ready = !!destination(s);
    delete s.webhook_token;
    s.webhook_url = shownAddress(s);
    delete s.alerts_state; // bookkeeping (alerts.js)
    s.igdb_secret_set = !!s.igdb_client_secret;
    delete s.igdb_client_secret;
    s.yamtrack_password_set = !!s.yamtrack_password;
    delete s.yamtrack_password;
    delete s.yamtrack_last; // GET /yamtrack/status
    delete s.yamtrack_salt;
    delete s.gametrack_state; // GET /gametrack/status
    delete s.reporting; // sign-ins of other services: GET /reporting says what may be said
    delete s.reporting_last;
    delete s.homeassistant; // GET /homeassistant
    delete s.reporting_library; // names this library in what it sends (reporting/library.js)
    delete s.igdb_token;
    delete s.suggest_seen; // bookkeeping (passed.js)
    delete s.suggest_taste; // GET /suggest/taste (gametaste.js)
    delete s.suggest_outside; // GET /suggest/feedback (suggest-outside.js)
    delete s.suggest_tonight; // GET /suggest says it (tonight.js)
    delete s.icloud_sign_in_copy;
    delete s.icloud_accounts_revision;
    delete s.nintendo_sign_ins; // sign-in links waiting for their answer (verifiers): never sent out
    delete s.steam_reviews_at; // bookkeeping (steamreviews.js)
    delete s.steam_tags_at; // ... (steamtags.js)
    delete s.igdb_match_v;
    delete s.igdb_tags_v;
    delete s.wish_dates;
    delete s.legend_eras; // your own eras: GET /legends, not a setting
    delete s.legend_eras_dismissed;
    delete s.play_timer; // GET /timer
    return s;
  }
}

/** The most views the Library keeps. */
const VIEWS_MAX = 30;
const VALID_MODES = ['off', 'hourly', 'hours', 'daily', 'days', 'weekly', 'monthly'];

/** A GameTrack username as typed (or @name, or the profile's address), or null when it can't be one. */
export function gameTrackName(raw) {
  const name = String(raw ?? '').trim().replace(/^(https?:\/\/)?(www\.)?gametrack\.app\/users?\//i, '').replace(/^@/, '').replace(/[/?#].*$/, '');
  return /^[^\s\\%]{1,60}$/.test(name) && !/^\.+$/.test(name) ? name : null;
}

export function validateSettings(patch) {
  const out = {};
  const errors = [];
  for (const [k, v] of Object.entries(patch)) {
    if (!Object.hasOwn(DEFAULT_SETTINGS, k)) continue; // not `in`: that also sees toString, constructor, ...
    const def = DEFAULT_SETTINGS[k];
    if (typeof def === 'number') {
      // numbers and numeric strings only (Number() would turn null, '', true and [3] into numbers)
      const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN;
      if (!Number.isFinite(n)) { errors.push(`${k} must be a number`); continue; }
      out[k] = n;
    } else if (typeof def === 'boolean') {
      if (!BOOLS.has(v)) { errors.push(`${k} must be true or false`); continue; }
      out[k] = BOOLS.get(v);
    } else {
      out[k] = String(v ?? '');
    }
  }
  const badInt = (k, min, max) => k in out && !(Number.isInteger(out[k]) && out[k] >= min && out[k] <= max);
  if ('schedule_mode' in out && !VALID_MODES.includes(out.schedule_mode)) errors.push(`schedule_mode must be one of ${VALID_MODES.join(', ')}`);
  if ('schedule_time' in out && !/^([01]\d|2[0-3]):[0-5]\d$/.test(out.schedule_time)) errors.push('schedule_time must be HH:MM');
  for (const k of ['weekly_summary_time', 'backup_time']) if (k in out && !/^([01]\d|2[0-3]):[0-5]\d$/.test(out[k])) errors.push(`${k} must be HH:MM`);
  if (badInt('fixes_keep', 20, 2000)) errors.push('fixes_keep must be 20..2000');
  if (badInt('fixes_days', 7, 3650)) errors.push('fixes_days must be 7..3650');
  if (badInt('backup_keep', 1, 90)) errors.push('backup_keep must be 1..90');
  if (badInt('schedule_every', 1, 365)) errors.push('schedule_every must be 1..365');
  if (badInt('schedule_weekday', 0, 6)) errors.push('schedule_weekday must be 0..6');
  if (badInt('schedule_monthday', 1, 28)) errors.push('schedule_monthday must be 1..28');
  if (badInt('week_starts_on', 0, 6)) errors.push('week_starts_on must be 0..6 (0 = Sunday)');
  for (const k of ['min_session_minutes', 'max_overage_minutes']) if (k in out && out[k] < 0) errors.push(`${k} cannot be negative`);
  // play shorter than this is noise, so two hours at most (the settings page's limit): more would leave real play uncounted
  // (a delta below it waits for more, forever when it is a day's worth)
  if ('min_session_minutes' in out && out.min_session_minutes > 120) errors.push('min_session_minutes must be 0..120');
  if ('max_overage_minutes' in out && out.max_overage_minutes > 1440) errors.push('max_overage_minutes must be 0..1440');
  // per-day caps for dated history: a day has 1440 minutes, and 0 or less would leave no room at all
  for (const k of ['history_max_day_minutes', 'history_max_game_day_minutes']) if (k in out && (out[k] < 1 || out[k] > 1440)) errors.push(`${k} must be 1..1440`);
  if (String(out.webhook_url || '').includes('••')) errors.push('webhook_url must be the whole address, without the hidden characters');
  else if (out.webhook_url && !/^https?:\/\//.test(out.webhook_url)) errors.push('webhook_url must be http(s)');
  if (out.webhook_kind === 'ntfy' && out.webhook_url && !/^https?:\/\/[^/]+\/[^/?#]+\/?$/.test(out.webhook_url)) errors.push('webhook_url must be the address of an ntfy topic, like https://ntfy.sh/my-topic');
  if (out.webhook_kind === 'apprise' && out.webhook_url && !/^https?:\/\/[^?#]+\/notify\/[\w-]+\/?$/.test(out.webhook_url)) errors.push('webhook_url must be Apprise’s address with /notify/ and your key, like http://apprise.local:8000/notify/my-key');
  if (out.webhook_kind === 'discord' && out.webhook_url && !discordLink(out.webhook_url)) errors.push('webhook_url must be a Discord channel’s webhook URL, like https://discord.com/api/webhooks/…');
  if (out.webhook_kind === 'fluxer' && out.webhook_url && !fluxerLink(out.webhook_url)) errors.push('webhook_url must be a Fluxer channel’s webhook URL, with /webhooks/, a number and a long code in it');
  if (out.webhook_kind === 'apprise') { if (out.webhook_chat && !/^[\w\-, ]{1,100}$/.test(out.webhook_chat.trim())) errors.push('webhook_chat must be an Apprise tag, like phone'); }
  else if (out.webhook_chat && !/^(-?\d+|@\w+)$/.test(out.webhook_chat.trim())) errors.push('webhook_chat must be a Telegram chat id (a number) or a channel like @name');
  if (out.yamtrack_url) {
    let u = out.yamtrack_url.trim();
    if (!/^https?:\/\//i.test(u)) u = `http://${u}`;
    try { const x = new URL(u); out.yamtrack_url = `${x.origin}${x.pathname.replace(/\/+$/, '')}`; } catch { errors.push('yamtrack_url must be an address like http://yamtrack.local:8000'); }
  }
  if (out.gametrack_username) {
    out.gametrack_username = gameTrackName(out.gametrack_username) ?? '';
    if (!out.gametrack_username) errors.push('gametrack_username must be a GameTrack username, like joe');
  }
  for (const [k, allowed] of Object.entries(ENUMS)) if (k in out && !allowed.includes(out[k])) errors.push(`${k} must be one of ${allowed.join(', ')}`);
  if ('accent' in out && !/^#[0-9a-f]{6}$/i.test(out.accent)) errors.push('accent must be a #rrggbb color');
  if ('currency' in out) { out.currency = out.currency.trim().toUpperCase(); if (!/^[A-Z]{3}$/.test(out.currency)) errors.push('currency must be three letters, like USD or EUR'); }
  if ('dashboard_layout' in out) {
    const parts = out.dashboard_layout.split(',').map((x) => x.trim()).filter(Boolean);
    const names = parts.map((x) => x.replace(/^-/, ''));
    if (names.some((n) => !DASHBOARD_SECTIONS.includes(n)) || new Set(names).size !== names.length) errors.push(`dashboard_layout sections: ${DASHBOARD_SECTIONS.join(', ')}`);
    // sections added in later versions appear (hidden) at the end
    else out.dashboard_layout = [...parts, ...DASHBOARD_SECTIONS.filter((n) => !names.includes(n)).map((n) => `-${n}`)].join(',');
  }
  if ('library_views' in out && out.library_views) {
    let views = null;
    try { views = JSON.parse(out.library_views); } catch { /* said below */ }
    const good = Array.isArray(views) && views.length <= VIEWS_MAX && views.every((v) => typeof v?.name === 'string' && v.name.trim() && v.name.length <= 40 && typeof v.q === 'string' && v.q.length <= 2000);
    if (!good) errors.push(`library_views must be up to ${VIEWS_MAX} views, each with a name of up to 40 letters and its filters`);
    else out.library_views = views.length ? JSON.stringify(views.map((v) => ({ name: v.name.trim(), q: v.q.replace(/^\?/, '') }))) : '';
  }
  if ('hide_info' in out) {
    const names = out.hide_info.split(',').map((x) => x.trim()).filter(Boolean);
    if (names.some((n) => !INFO_KINDS.includes(n))) errors.push(`hide_info kinds: ${INFO_KINDS.join(', ')}`);
    else out.hide_info = INFO_KINDS.filter((n) => names.includes(n)).join(',');
  }
  return { values: out, errors };
}
