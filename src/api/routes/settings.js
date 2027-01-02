// Settings, assumed history, API tokens and pairing a TV.
import crypto from 'node:crypto';
import { clientAddress } from './common.js';
import { validateSettings } from '../../services/settings.js';
import { describeSchedule, nextRun } from '../../services/schedule.js';
import { libraryId } from '../../reporting/library.js';
import { endHomeKey, saveHome } from '../../services/homeassistant.js';
import { destination, sendTest, withoutShown } from '../../services/webhook.js';
import { memo } from '../../services/stats.js';
import { reinferPending, relearnStyle } from '../../services/inference.js';
import { flushRollups } from '../../services/rollup.js';
import { reconcileAssumed, assumedSummary } from '../../services/assumed.js';
import { HttpError, routeId, background } from '../../util.js';
import { CALENDARS, MCP_SCOPES, SHEETS } from '../../auth.js';
import { BRAND } from '../../brand.js';

/** Registers this file's routes on r, in the order they have always had. */
export function register(r, app, ctx) {
  const { db, settings, sync, auth } = ctx;

  // ---------- settings & tokens ----------
  r.get('/api/v1/settings', () => {
    const s = settings.public();
    return { ...s, schedule_label: describeSchedule(s), next_global_run: nextRun(s, Date.now()), display_defaults: settings.displayDefaults() };
  }, { summary: 'Get settings. display_defaults: what each setting of how things look starts as' });
  // an address sent without its kind is a plain webhook's, whatever channel was saved before it
  const withKind = (body) => (body?.webhook_url && !('webhook_kind' in body) && ['discord', 'fluxer'].includes(settings.all().webhook_kind) ? { ...body, webhook_kind: 'webhook' } : body);
  r.put('/api/v1/settings', (c) => {
    const v = validateSettings(withKind(withoutShown(c.body, settings.all())) || {});
    if (v.errors.length) throw new HttpError(400, v.errors.join('; '));
    const prev = settings.all();
    // SEC-1: the saved Yamtrack password belongs to the address and user it was saved for. Another
    // address or user drops it unless a password comes with the change, so it is never sent elsewhere.
    if (['yamtrack_url', 'yamtrack_username'].some((k) => k in v.values && v.values[k] !== prev[k]) && !('yamtrack_password' in v.values)) v.values.yamtrack_password = '';
    // and so does a notification token: another service, address or chat drops it unless it comes along
    if (['webhook_kind', 'webhook_url', 'webhook_chat'].some((k) => k in v.values && v.values[k] !== prev[k]) && !('webhook_token' in v.values)) v.values.webhook_token = '';
    settings.set(v.values);
    for (const a of db.prepare('SELECT id FROM accounts').all()) sync.refreshNext(a.id);
    // new IGDB credentials: a new token, and a pass right away
    if (['igdb_client_id', 'igdb_client_secret', 'igdb_enabled'].some((k) => k in v.values && v.values[k] !== prev[k])) { settings.set({ igdb_token: null }); app.igdb?.kick?.(); }
    if (v.values.steam_reviews && !prev.steam_reviews) { app.steamReviews?.kick?.(); app.steamTags?.kick?.(); }
    // one more place to look: the games nothing was found for are looked up again
    if (v.values.igdb_wikidata && !prev.igdb_wikidata) { app.igdb?.forgetMisses?.(); app.igdb?.kick?.(); }
    // another Yamtrack server or user holds none of what was sent: the next send carries every game
    if (['yamtrack_url', 'yamtrack_username'].some((k) => k in v.values && v.values[k] !== prev[k])) { db.prepare('DELETE FROM yamtrack_sent').run(); settings.set({ yamtrack_last: null }); }
    // turned on: the first send starts now (GET /yamtrack/status follows it)
    if (v.values.yamtrack_auto && !prev.yamtrack_auto && app.yamtrack?.configured()) background(app.yamtrack.send({ reason: 'auto' }), app.log, 'Yamtrack send');
    // another GameTrack profile: nothing of it was taken yet
    if ('gametrack_username' in v.values && v.values.gametrack_username.toLowerCase() !== prev.gametrack_username.toLowerCase()) { settings.set({ gametrack_state: null }); app.gametrack?.changed(); }
    // history caps changed -> re-date history with the new limits
    if ('history_learn' in v.values && v.values.history_learn !== prev.history_learn) relearnStyle(db, { settings: settings.all() });
    if (['history_max_day_minutes', 'history_max_game_day_minutes', 'use_recent_on_import'].some((k) => k in v.values && v.values[k] !== prev[k])) {
      db.prepare('UPDATE entries SET inferred_v = 0 WHERE baseline_min > 0').run();
      flushRollups(db);
      reinferPending(db, { settings: settings.all() });
      flushRollups(db);
    }
    // hours for games a platform reports no time for: added, or taken away again, at once
    if ('assumed_hours' in v.values && v.values.assumed_hours !== prev.assumed_hours) reconcileAssumed(db, settings, { log: app.log });
    const s = settings.public();
    return { ...s, schedule_label: describeSchedule(s) };
  }, { summary: 'Update settings (partial)', body: 'Any subset of the settings object' });
  r.post('/api/v1/notifications/test', async (c) => {
    const v = validateSettings(Object.fromEntries(Object.entries(withKind(withoutShown(c.body, settings.all())) || {}).filter(([k]) => /^webhook_(kind|url|token|chat)$/.test(k))));
    if (v.errors.length) throw new HttpError(400, v.errors.join('; '));
    const saved = settings.all();
    const s = { ...saved, ...v.values };
    // (the saved token goes only where it was saved for)
    if (!v.values.webhook_token && ['webhook_kind', 'webhook_url', 'webhook_chat'].some((k) => s[k] !== saved[k])) s.webhook_token = '';
    const to = destination(s);
    if (!to) throw new HttpError(400, 'Fill in where to send notifications first');
    try { await sendTest(to); } catch (err) { throw new HttpError(502, err.message); }
    return { ok: true };
  }, { summary: 'Send a test message to the saved notification channel, or to the one sent (nothing is saved)', body: '{ webhook_kind?: webhook|ntfy|gotify|telegram|apprise|discord|fluxer, webhook_url?, webhook_token?, webhook_chat? }', returns: '{ ok }' });
  r.get('/api/v1/history/assumed', () => memo(db, `assumed:${settings.get('assumed_hours')}`, () => assumedSummary(db, settings)), {
    summary: 'Assumed hours (setting assumed_hours): what they add, or would add, for games a platform reports achievements for and no playtime (Xbox 360, PS3)',
    returns: '{ enabled, games, minutes (what the library calls for), no_typical (those of them IGDB has no typical time for: guessed from the unlocks alone), tuned: [{ platform, scale, games }] (a platform whose guesses are scaled by what its own games with real hours took: 40 or more of them, between 0.5 and 2, none within 15% of 1), counted_games, counted_minutes (in your totals now), '
      + 'by_platform: [{ platform, games, minutes }], top: [{ game_id, title, minutes }] }. Each is worked out from the sittings its unlock times fall into, how long they ran, over how many days and how rare the unlocks are, weighed with IGDB\'s typical time for the game x the share of its achievements you unlocked where IGDB knows one, '
      + 'dated by the unlocks; it is an entry of its own (ext_id assumed:<entry id>; meta.assumed says how it was worked out: { minutes, low, high (the range they likely fall in), unlocked, total, sittings, unlock_days, typical, typical_minutes (null without an IGDB time), share, floor, capped, genre (the factor IGDB\'s genres gave, when not 1), own (the scale the library\'s own games gave, when not 1), before (an Xbox 360 game Xbox reports time for: the guess covers only its unlocks before this time, its years on the 360) }) and history of basis "assumed".',
  });

  r.get('/api/v1/tokens', () => db.prepare('SELECT id, name, prefix, scope, created_at, last_used_at FROM api_tokens ORDER BY id').all(), { summary: 'List API tokens', returns: '[{ id, name, prefix, scope: full|read|home|helper|calendar|calendar-releases|sheet-games|sheet-plays|mcp|mcp-write, created_at, last_used_at }]' });
  r.post('/api/v1/tokens', (c) => (Object.hasOwn(CALENDARS, c.body.scope ?? '') ? auth.createCalendarLink(c.body.scope) : Object.hasOwn(SHEETS, c.body.scope ?? '') ? auth.createSheetLink(c.body.scope) : Object.hasOwn(MCP_SCOPES, c.body.scope ?? '') ? auth.createMcpToken(c.body.name, c.body.scope) : auth.createToken(c.body.name, c.body.scope || 'full')), {
    summary: 'Create an API token (shown once). scope read: stats, the library and what is being played, read only (a TV, a dashboard). scope calendar: no API token but a private calendar link; `path` is its address on this server, an iCalendar feed of the last two years of sessions. scope calendar-releases: the same for the games on your wishlists that are still to come. scope sheet-games, sheet-plays: a private link to your games, or your play by day, as CSV for a spreadsheet. scope mcp: a key for this server\'s MCP endpoint (`path`) and nothing else, read only; mcp-write: the same, and it can log play and set a status or rating', body: '{ name, scope?: full|read|calendar|calendar-releases|sheet-games|sheet-plays|mcp|mcp-write }', returns: '{ id, token, scope, path? (calendar and spreadsheet links, MCP keys), guide? (MCP keys: the page with setup steps) }',
  });

  // ---------- pairing a TV ----------
  // A device with no keyboard (Vestigo on Apple TV) asks for a code, shows it, and polls; someone
  // signed in to the web app types the code in Settings, which gives the device a read-only token.
  // Pending pairings live in memory only, for ten minutes.
  const PAIR_TTL = 10 * 60_000;
  const PAIR_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // no I or O: read off a TV across a room
  const pairings = app.pairings || new Map(); // secret id -> { code, name, created, token }
  const PAIR_HANDED = 60_000; // how long the token can be asked for again after it was first handed over
  const prunePairings = () => { const now = Date.now(); for (const [k, p] of pairings) if (now - p.created > PAIR_TTL || (p.handed && now - p.handed > PAIR_HANDED)) pairings.delete(k); };
  r.post('/api/v1/pair', (c) => {
    prunePairings();
    // SEC-3: 20 pending from anyone used to lock every TV out for ten minutes. Now one address may
    // have 3 waiting, and a full list lets the oldest go (its TV simply asks for a new code)
    const from = clientAddress(c.req);
    const mine = [...pairings].filter(([, p]) => p.from === from && !p.token);
    if (mine.length >= 3) pairings.delete(mine[0][0]);
    if (pairings.size >= 50) pairings.delete([...pairings].find(([, p]) => !p.token)?.[0] ?? [...pairings.keys()][0]);
    const fallback = c.body.for === 'homeassistant' ? 'Home Assistant' : 'Apple TV';
    const name = String(c.body.name || fallback).replace(/\s+/g, ' ').trim().slice(0, 60) || fallback;
    let code;
    do code = Array.from(crypto.randomBytes(6), (b) => PAIR_LETTERS[b % PAIR_LETTERS.length]).join('');
    while ([...pairings.values()].some((p) => p.code === code));
    const id = crypto.randomBytes(24).toString('base64url');
    pairings.set(id, { code, name, created: Date.now(), token: null, from, home: c.body.for === 'homeassistant' });
    return { id, code, expires_in: PAIR_TTL / 1000, poll_seconds: 2 };
  }, {
    summary: 'Start pairing a device (a TV): returns a code to show, and a secret id to poll GET /pair/{id} with until someone enters the code in Settings',
    tag: 'auth', public: true, body: '{ name? (shown in the token list, e.g. "Living room Apple TV"), for?: homeassistant (a key for /homeassistant/... instead of a read-only one) }', returns: '{ id (secret), code (6 letters), expires_in (seconds), poll_seconds }',
  });
  r.get('/api/v1/pair/:id', (c) => {
    prunePairings();
    const p = pairings.get(c.params.id);
    if (!p) throw new HttpError(404, 'This pairing code has expired. Start again for a new one.');
    if (!p.token) return { status: 'pending', code: p.code };
    // handed over, and asked for again for a minute after: a reply lost on the way left the device
    // showing a new code and the first token unused (TV-10)
    p.handed ??= Date.now();
    return { status: 'paired', token: p.token, scope: p.home ? 'home' : 'read' };
  }, {
    summary: 'Poll a pairing: pending until the code is entered, then the read-only token (repeated for a minute, for a reply that was lost)', tag: 'auth', public: true,
    returns: '{ status: pending, code } | { status: paired, token, scope: read|home }; 404 when expired or handed over more than a minute ago',
  });
  r.post('/api/v1/pair/approve', (c) => {
    if (c.auth.via === 'token') throw new HttpError(403, `Enter the code in ${BRAND.name}'s Settings, signed in`);
    prunePairings();
    const code = String(c.body.code || '').toUpperCase().replace(/[^A-Z]/g, '');
    const p = [...pairings.values()].find((x) => x.code === code && !x.token);
    if (!p) throw new HttpError(404, 'No device is showing that code. Check the code, or start pairing again on the device.');
    // Leave a code pending if it was typed on the other device's screen.
    // Existing clients that send only the code can still pair.
    const kind = p.home ? 'homeassistant' : 'tv';
    if (c.body.for != null && c.body.for !== kind) {
      throw new HttpError(400, p.home ? 'Enter this code in Settings › Home Assistant.' : 'This code belongs to a TV. Choose Pair a TV in Settings.');
    }
    const t = p.home ? auth.createHomeToken(p.name) : auth.createToken(p.name, 'read');
    if (p.home) libraryId(settings); // what Home Assistant tells one library from another by
    if (p.home && typeof c.body.changes === 'boolean') saveHome(db, { changes: c.body.changes });
    p.token = t.token;
    return { ok: true, name: p.name, token_id: t.id, for: p.home ? 'homeassistant' : 'tv' };
  }, { summary: 'Enter the code a device shows: it gets a read-only API token (listed under API tokens, revoke it there)', tag: 'auth', body: '{ code, changes?: boolean (Home Assistant: may it use the timer, log play and set a status or rating) }', returns: '{ ok, name, token_id, for: tv|homeassistant }' });
  r.delete('/api/v1/tokens/:id', async (c) => {
    const id = routeId(c.params.id);
    // A replacement pairing may reuse the number as soon as this key is gone.
    if (!endHomeKey(db, app.reporting, id)) {
      const pc = db.prepare("SELECT 1 FROM api_tokens WHERE id = ? AND scope = 'helper'").get(id);
      db.prepare('DELETE FROM api_tokens WHERE id = ?').run(id);
      if (pc) await sync.forgetPc?.(id);
    }
    return { ok: true };
  }, { summary: 'Revoke an API token (with a Home Assistant key, nothing more is sent there either)' });
}
