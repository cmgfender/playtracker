// Platform accounts, syncs and what is being played now.
import { createHash, randomBytes } from 'node:crypto';
import { accountWatermark, reserveAccountId, steamProfile, duplicateAccounts, foldDuplicateAccounts, signInKeys, playerOf, samePlayer, connectedTwice } from '../../services/accountmerge.js';
import { freeName, namesake } from '../../services/accountnames.js';
import { tx } from '../../db.js';
import { providers } from '../../providers/index.js';
import { identityOf } from '../../providers/serveruser.js';
import { baseUrl } from '../../providers/address.js';
import { parseAccount, safeJson } from '../../services/sync.js';
import { familyOf } from '../../services/platforms.js';
import { unlinkCopyDecisions } from '../../services/copy-review.js';
import { copyPlatform } from '../../services/release-evidence.js';
import { helperAccounts } from '../../services/galaxyhelper.js';
import { memo, holdingMemo } from '../../services/stats.js';
import { validateSettings } from '../../services/settings.js';
import { pruneEmptyGames, manualEntry, cleanTitle } from '../../services/library.js';
import { relearnStyle } from '../../services/inference.js';
import { applyLicenses } from '../../services/licenses.js';
import { httpJson, ProviderError } from '../../providers/http.js';
import { HttpError, routeId, toInt, toTime, launchCount, background } from '../../util.js';
import { publicAccount, requireReportAccount, requireFields, cleanFields, mask, MAX_PLAYTIME_MIN, objectField, boolField, textOr } from './common.js';

/** Registers this file's routes on r, in the order they have always had. */
import { assumedSql, ASSUMED_PREFIX } from '../../services/assumed.js';
// a game kept when its service is unlinked says the service's name, not its key
const SERVICE_NAMES = { __proto__: null, retroachievements: 'RetroAchievements', romm: 'RomM', gamevault: 'GameVault', lichess: 'Lichess', guildwars2: 'Guild Wars 2', questarr: 'Questarr', chesscom: 'Chess.com', activitywatch: 'ActivityWatch', pcgames: 'PC games', gamescrobbler: 'GameScrobbler', tetrio: 'TETR.IO', drop: 'Drop', gaseous: 'Gaseous', onlinego: 'Online-Go', homeassistant: 'Home Assistant', rescuetime: 'RescueTime', zaparoo: 'Zaparoo', muos: 'muOS', lishogi: 'Lishogi', tachi: 'Tachi', bungie: 'Bungie', itch: 'itch.io', gog: 'GOG', epic: 'Epic Games' };

export function register(r, app, ctx) {
  const { clamp, preview, arr, db, settings, sync, offered, signIns, dry, assumeInStep } = ctx;

  // ---------- accounts & syncs ----------
  // Private per-library salt. A newer key with the same visible ending must
  // invalidate the sheet. Never send the key or a stable fingerprint of it.
  // Record explicit changes to the linked accounts separately from
  // library edits. The opaque revision contains no credentials or IDs.
  const accountChange = () => {
    if (!sync.onDevice) return;
    db.prepare('INSERT OR REPLACE INTO settings(key,value) VALUES (?,?)')
      .run('icloud_accounts_revision', JSON.stringify(randomBytes(16).toString('hex')));
    settings.cache = null;
  };
  const salt = randomBytes(32);
  const stamp = fields => createHash('sha256').update(salt).update(JSON.stringify(fields)).digest('hex');
  const version = a => stamp([a.id, a.platform, a.created_at, a.name, a.enabled, a.schedule, a.config]);
  // Only data unlink would remove belongs in its confirmation. A session
  // note can change without affecting totals. A game note survives unlinking.
  // Group in SQLite to avoid sending one JS object per session over the
  // embedded bridge. Keep only the digest, until something it names changes.
  const removal = a => holdingMemo(db, 'unlink:' + stamp([version(a), a.minutes, a.games]), () => {
    let token = stamp([version(a), a.minutes, a.games]);
    const read = db.prepare(`SELECT e.id, e.game_id, e.platform, e.ext_id, e.playtime_min, e.excluded,
      (SELECT COUNT(*) FROM achievements WHERE entry_id = e.id AND unlocked = 1) AS unlocked,
      (SELECT json_group_array(json_array(s.id, s.kind, s.minutes, s.started_at, s.ended_at,
        s.window_start, s.window_end, s.note)) FROM sessions s WHERE s.entry_id = e.id) AS history
      FROM entries e WHERE e.account_id = ? AND e.id > ? ORDER BY e.id LIMIT 128`);
    let cursor = Number.MIN_SAFE_INTEGER;
    for (;;) {
      const rows = read.all(a.id, cursor);
      if (rows.length) token = stamp([token, rows]);
      if (rows.length < 128) return token;
      cursor = rows.at(-1).id;
    }
  });
  const read = a => ({ ...publicAccount(a, sync), version: version(a) });
  const accountRows = `SELECT a.*, (SELECT COUNT(*) FROM entries e WHERE e.account_id = a.id) games,
      (SELECT COALESCE(SUM(playtime_min),0) FROM entries e WHERE e.account_id = a.id AND e.excluded = 0) minutes FROM accounts a`;
  const guard = (c, a, deleting = false) => {
    if (c.query.if_version !== undefined && c.query.if_version !== version(a)) {
      throw new HttpError(409, 'This account changed. Open Accounts again and check the latest details before continuing.');
    }
    if (deleting && c.query.if_removal !== undefined && c.query.if_removal !== removal(a)) {
      throw new HttpError(409, 'Your library changed. Reload Accounts and check what will be removed before unlinking.', { code: 'unlink_changed' });
    }
  };
  const versionQuery = { if_version: 'Account version from the open sheet. Reject an outdated edit with 409.' };
  // The Library groups copies by title and hides private games. Return counts
  // without titles, leaving entry counts and the unlink confirmation unchanged.
  const inventory = id => memo(db, 'account-inventory:' + id, () => db.prepare(`SELECT
    COUNT(DISTINCT e.game_id) AS title_count,
    COUNT(DISTINCT CASE WHEN g.hidden=1 THEN e.game_id END) AS hidden_games,
    COALESCE(SUM(CASE WHEN e.excluded=1 THEN e.playtime_min END),0) AS excluded_minutes
    FROM entries e JOIN games g ON g.id=e.game_id WHERE e.account_id=?`).get(id));
  r.get('/api/v1/accounts', () => db.prepare(accountRows + ' ORDER BY a.id').all()
    .map(parseAccount).map(a => ({ ...read(a), ...inventory(a.id), removal_version: removal(a) })),
    { summary: 'List linked accounts with title counts, hidden game counts and excluded minutes' });

  r.post('/api/v1/accounts/test', async (c) => {
    const platform = String(c.body.platform || '');
    if (offered && platform !== 'custom' && !offered.includes(platform)) throw new HttpError(400, `${platform} isn't available in this app`);
    const config = cleanFields(platform, objectField(c.body, 'config') || {});
    requireFields(platform, config);
    const p = providers[platform];
    if (p.push) return { ok: true, games: 0 };
    const warnings = [];
    let calls = 0;
    const mine = c.body.account_id == null ? null : sync.account(routeId(c.body.account_id));
    const ctx = {
      http: (url, opts, cfg = {}) => httpJson(url, opts, { ...cfg, onResult: () => { calls++; } }),
      // a test only samples: never spend an hourly budget (Xbox) before the real import runs
      getEntry: () => null, warn: (m) => warnings.push(m), remainingBudget: (limit) => Math.ceil(limit * 0.15) + 3, stopped: () => false, signIns,
      several: () => !!db.prepare('SELECT 1 FROM accounts WHERE platform = ? AND id != ? LIMIT 1').get(platform, mine?.id ?? 0),
    };
    const fake = { id: 0, platform, config, state: {} };
    let res;
    try {
      res = await p.fetchLibrary(fake, ctx);
    } catch (err) {
      // the platform said no: never relay its status (its 401 is not a Vestigo login, a
      // missing one is not an internal error) - a rejected sign-in or field 422, anything else 502
      if (!(err instanceof ProviderError)) throw err;
      throw new HttpError(err.auth || err.field ? 422 : 502, err.message, err.field ? { field: err.field } : undefined);
    }
    // (a fresh token for an account that is here: only its reply says so)
    const [was, now] = [mine, { platform, state: res.state }].map((a) => a && a.platform === platform ? playerOf(a) : null);
    if (was && now && was.split(':')[0] !== now.split(':')[0]) throw new HttpError(409, `This sign-in belongs to another ${p.label} account. Connect it as a new account so the two stay separate.`);
    app.checkMemberSource?.(platform,config,res.state);
    const [twin] = samePlayer(db, { id: mine?.id, platform, config, state: res.state });
    if (twin && !mine) throw new HttpError(409, connectedTwice(p, twin));
    let presence = null;
    if (p.presence) {
      try { const pr = await p.presence({ ...fake, state: res.state || {} }, ctx); presence = pr ? (pr.unavailable || `ok (${pr.playing.length ? `playing ${pr.playing.map((x) => x.title || x.extId).join(', ')}` : 'not playing'})`) : 'skipped'; } catch (err) { presence = `unavailable: ${err.message}`; }
    }
    const withDates = res.items.filter((i) => i.lastPlayedAt || i.firstPlayedAt).length;
    return {
      ok: true, ...(p.group === 'stats' ? { stats: res.info?.stats ?? 0 } : {}), games: res.items.length, played: res.items.filter((i) => i.playtimeMin > 0).length, minutes: res.items.reduce((a, i) => a + (i.playtimeMin || 0), 0),
      with_dates: withDates, presence, api_calls: calls,
      warning: [res.info?.deferred ? `Sampled a few of ${res.info.titles} titles; the full import runs within the hourly API limit after saving` : res.warning, ...warnings].filter(Boolean).join('; ') || null,
      account_created_at: res.state?.account_created_at || null, sample: res.items.slice(0, 5).map((i) => i.title),
    };
  }, { summary: 'Test credentials without saving', body: '{ platform, config, account_id? (the account being edited) }' });

  function checkSteam(config,except) {
    const profile=steamProfile(config.steam_id);
    if (!profile) throw new HttpError(400,'Enter your Steam profile.',{field:'steam_id'});
    for (const other of db.prepare("SELECT * FROM accounts WHERE platform='steam'").all().map(parseAccount)) {
      if (other.id!==except && (steamProfile(other.config.steam_id)===profile || other.state.steamid64===profile))
        throw new HttpError(409,'This Steam account is already connected as “'+other.name+'”. Update its key under Accounts.');
    }
  }

  const hasGames = (id) => !!db.prepare('SELECT 1 FROM entries WHERE account_id = ? LIMIT 1').get(id);

  /** The same account linked a second time would count every hour again. Steam's own check is above. */
  function checkTwice(platform, config, except) {
    app.checkMemberSource?.(platform, config);
    if (platform === 'steam') return;
    // (every PC sends to the one account there is)
    if (providers[platform].helper) {
      const other = db.prepare('SELECT name FROM accounts WHERE platform = ? AND id IS NOT ?').get(platform, except ?? null);
      if (other) throw new HttpError(409, `${providers[platform].label} is already connected as “${other.name}”. To add another PC, open that account.`);
      return;
    }
    const mine = new Set(signInKeys(platform, config));
    for (const other of db.prepare('SELECT * FROM accounts WHERE platform = ?').all(platform).map(parseAccount)) {
      if (other.id !== except && signInKeys(platform, other.config).some((k) => mine.has(k)))
        throw new HttpError(409, `This ${providers[platform].label} account is already connected as “${other.name}”. Change its sign-in under Accounts.`);
    }
  }

  r.post('/api/v1/accounts', (c) => {
    const platform = String(c.body.platform || '');
    if (offered && platform !== 'custom' && !offered.includes(platform)) throw new HttpError(400, `${platform} isn't available in this app`);
    const config = cleanFields(platform, objectField(c.body, 'config') || {});
    requireFields(platform, config);
    const name = freeName(db, platform, String(c.body.name || providers[platform].label).slice(0, 80));
    const enabled = c.body.enabled == null ? 1 : boolField(c.body, 'enabled');
    let schedule = null;
    if (objectField(c.body, 'schedule')) {
      const v = validateSettings(c.body.schedule);
      if (v.errors.length) throw new HttpError(400, v.errors.join('; '));
      schedule = JSON.stringify(v.values);
    }
    if (platform==='steam') checkSteam(config);
    checkTwice(platform, config);
    const id=tx(db,()=>{
      // A chatty client may retry DELETE or send another report after the
      // replacement has connected. Never hand the old URL to a new account.
      const next=accountWatermark(db)+1;
      db.prepare('INSERT INTO accounts(id, platform, name, config, enabled, schedule, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(next,platform,name,JSON.stringify(config),enabled,schedule,Date.now());
      reserveAccountId(db,next);
      accountChange();
      return next;
    });
    if (enabled && !providers[platform].push && c.body.sync !== false) background(sync.sync(id, 'initial'), app.log, 'First sync');
    return read(sync.account(id));
  }, { summary: 'Link an account (starts the initial import)', body: '{ platform, name?, config, enabled?, schedule?, sync? }' });

  r.patch('/api/v1/accounts/:id', async (c) => {
    const a = sync.account(routeId(c.params.id));
    if (!a) throw new HttpError(404, 'Account not found');
    guard(c, a);
    const b = c.body;
    const config = { ...a.config };
    const enabled = 'enabled' in b ? boolField(b, 'enabled') : (a.enabled ? 1 : 0);
    objectField(b, 'schedule');
    const changed = new Set();
    const given = new Set();
    for (const [k, v] of Object.entries(cleanFields(a.platform, objectField(b, 'config') || {}))) {
      if (typeof v === 'string' && v.startsWith('••••••') && v === mask(a.config[k])) continue;
      given.add(k);
      if (v !== a.config[k]) changed.add(k);
      config[k] = v;
    }
    // A newly supplied sign-in replaces the inactive alternative. The
    // provider prefers a stored token, even if the user just pasted a link.
    if (a.platform === 'nintendo') {
      for (const [key, other] of [['sign_in_link', 'session_token'], ['session_token', 'sign_in_link']]) {
        if (changed.has(key) && config[key] && !changed.has(other)) delete config[other];
      }
    }
    if (providers[a.platform]?.fields.some(f => changed.has(f.key) && (f.required || f.type === 'password'))) {
      requireFields(a.platform, config);
    }
    // SEC: a saved sign-in goes only to the server it was saved for. (The same address typed another way is no move.)
    if (changed.has('url') && a.config.url && baseUrl(config.url) !== baseUrl(a.config.url)) {
      const kept = providers[a.platform]?.fields.find((f) => f.type === 'password' && a.config[f.key] && !given.has(f.key));
      if (kept) throw new HttpError(400, `Type the ${kept.label} again for the new address`, { field: kept.key });
    }
    if (a.platform==='steam' && config.steam_id!==a.config.steam_id) {
      checkSteam(config,a.id);
      const profile=steamProfile(config.steam_id);
      if (profile!==steamProfile(a.config.steam_id) && profile!==a.state.steamid64 &&
          db.prepare('SELECT 1 FROM entries WHERE account_id=? LIMIT 1').get(a.id))
        throw new HttpError(409,'Connect a different Steam profile as a new account so the two libraries stay separate.');
    }
    if (changed.size) checkTwice(a.platform, config, a.id);
    const name = String(b.name ?? a.name).slice(0, 80);
    const taken = name !== a.name && namesake(db, a.platform, name, a.id);
    if (taken) throw new HttpError(409, `Another ${providers[a.platform]?.label || a.platform} account is called “${taken.name}”. Choose a different name, so you can tell them apart.`);
    let state = a.state;
    // credentials changed -> drop cached tokens (other settings, e.g. presence, keep what the account learned)
    const creds = (cfg) => JSON.stringify((providers[a.platform]?.fields || []).filter((f) => f.required || f.type === 'password').map((f) => cfg[f.key] ?? null));
    const replaced = b.config && creds(config) !== creds(a.config);
    // The delayed handoff is bound to the exact remaining configuration.
    // Keep that binding intact until the sign-in arrives or is replaced.
    if (changed.size && !replaced && sync.waitingForSignIn(a)) {
      throw new HttpError(409, 'Wait for iCloud Keychain before changing connection settings, or enter a new sign-in now. You can still rename or pause this account.');
    }
    // (whose account it is stays known: a new password is the same person, and another name may not be)
    const known = () => (hasGames(a.id) ? identityOf(providers[a.platform], a.state) : {});
    // (the Nintendo sign-in for older days is a second one: replacing it leaves the first signed in,
    // whose link is spent, and replacing the first leaves this one)
    if (replaced && a.platform === 'nintendo') {
      const { parental_session_token, parental, ...main } = a.state || {};
      const second = changed.has('parental_sign_in_link');
      const first = changed.has('sign_in_link') || changed.has('session_token');
      state = { ...(first ? known() : main), ...(second || !parental_session_token ? {} : { parental_session_token, ...(parental ? { parental } : {}) }) };
    } else if (replaced) state = known();
    // a newly declared last-played meaning starts its calibration over (learned votes would override it)
    else if (b.config && (config.last_played_meaning || null) !== (a.config.last_played_meaning || null)) { const { calibration, ...rest } = state || {}; state = rest; }
    let schedule = a.schedule;
    if ('schedule' in b) {
      if (b.schedule) {
        const v = validateSettings(b.schedule);
        if (v.errors.length) throw new HttpError(400, v.errors.join('; '));
        schedule = v.values;
      } else schedule = null;
    }
    if (replaced && a.platform === 'xbox' && (a.state.xuid || a.state.verify_xuid || a.state.deferred_titles?.length || Object.keys(a.state.unconfirmed_since || {}).length ||
        db.prepare('SELECT 1 FROM entries WHERE account_id=? LIMIT 1').get(a.id))) {
      // A key can change without the player changing. Verify the owner before
      // writing anything, even if a client skipped the optional Test button.
      let expected = a.state.verify_xuid || a.state.xuid;
      let owner;
      try {
        if (!expected) {
          if (!a.config.api_key) {
            throw new HttpError(409, 'Wait for the original Xbox sign-in from iCloud Keychain or connect a separate account. Your saved games are unchanged.');
          }
          expected = await providers.xbox.owner(a, httpJson);
        }
        owner = await providers.xbox.owner({ config }, httpJson);
      } catch (e) {
        if (!(e instanceof ProviderError)) throw e;
        throw new HttpError(422, expected
          ? 'Couldn’t verify the Xbox profile. Check the key and try again. Your saved account is unchanged.'
          : 'Couldn’t verify the original Xbox profile. Retry with the original sign-in or connect a separate account to keep the libraries apart.');
      }
      const current = sync.account(a.id);
      if (!current || version(current) !== version(a)) {
        throw new HttpError(409, 'This account changed. Open Accounts again before replacing the key.');
      }
      if ([expected, current.state.xuid, current.state.verify_xuid].some(x => x && String(x) !== owner)) {
        throw new HttpError(409, 'This key belongs to a different Xbox profile. Connect it as a new account to keep both libraries separate.');
      }
      // Keep the latest import progress, including reads completed during
      // verification. Only the replaced key's rate-limit pause can be dropped.
      state = { ...current.state, xuid: owner };
      delete state.rate_limited_until;
      // A key can be rebound between Save and the first sync. Before
      // importing a history page without a player ID, confirm the owner again.
      state.verify_xuid = owner;
    }
    const trackerToggle = providers[a.platform]?.push && !!enabled !== !!a.enabled;
    const save = () => {
      if (trackerToggle) {
        // A pause is an explicit break, not a missed poll. Don't count any
        // time after the last observation, including on an older paused link.
        db.prepare('UPDATE presence SET ended_at = MAX(started_at, last_seen_at) WHERE account_id = ? AND ended_at IS NULL').run(a.id);
        if (enabled) state = { ...state, presence_resumed_at: Date.now() };
      }
      db.prepare('UPDATE accounts SET name = ?, config = ?, state = ?, enabled = ?, schedule = ? WHERE id = ?')
        .run(name, JSON.stringify(config), JSON.stringify(state), enabled, schedule ? JSON.stringify(schedule) : null, a.id);
    };
    if (trackerToggle || (sync.onDevice && (replaced || !!enabled !== !!a.enabled))) {
      tx(db, () => { save(); accountChange(); });
    } else save();
    if (replaced) sync.credentialsChanged(a.id, a.platform);
    else if (!enabled || config.presence !== a.config.presence) sync.resetPresence(a.id);
    sync.refreshNext(a.id);
    return read(sync.account(a.id));
  }, { query: versionQuery, summary: 'Update an account (name, credentials, enabled, schedule override)', body: '{ name?, config?, enabled?, schedule?: { schedule_mode, schedule_every, schedule_time, … } | null }' });

  // accounts linked twice (audit WEB-2): the server folds them once at start; this does it again, or previews it
  r.get('/api/v1/accounts/duplicates', () => ({ groups: duplicateAccounts(db) }), {
    summary: 'Accounts that are one account linked twice (the same player there, or the same sign-in typed twice)',
    returns: '{ groups: [{ keep, twins: [account ids], platform, name }] }',
  });
  r.post('/api/v1/accounts/fold-duplicates', (c) => {
    const out = foldDuplicateAccounts(db, { dryRun: dry(c), keep: c.query.keep === undefined ? null : routeId(c.query.keep) });
    for (const g of out) for (const id of g.folded || []) sync.forget(id);
    if (!dry(c) && out.length) for (const a of db.prepare('SELECT id FROM accounts').all()) sync.refreshNext(a.id);
    return { dry_run: dry(c), folds: out };
  }, {
    query: { keep: 'Only the group whose oldest account this is (default: all of them)' },
    summary: 'Fold accounts linked twice into the oldest: copies only a twin has move to it, a copy both have is kept once. Each fold is in Recent fixes (undoable). dry_run=true measures without changing anything',
    returns: '{ dry_run, folds: [{ keep, folded, moved, dropped, change } | { dry_run, label, effect }] }',
  });

  r.delete('/api/v1/accounts/:id', async (c) => {
    const id = routeId(c.params.id);
    const account = parseAccount(db.prepare(accountRows + ' WHERE a.id = ?').get(id));
    if (!account) throw new HttpError(404, 'Account not found');
    guard(c, account, true);
    const lastHelper = providers[account.platform]?.helper && !helperAccounts(db).some((x) => x.id !== id);
    let kept = 0;
    tx(db, () => {
      // the hours assumed for the account's copies go with them, first: left behind they went on
      // counting until some other account synced, and (being no account's) made each game look
      // held by something else, so a game you had marked was not kept by hand as below
      db.prepare(`DELETE FROM entries WHERE ${assumedSql('entries')} AND CAST(substr(ext_id, ${ASSUMED_PREFIX.length + 1}) AS INTEGER) IN (SELECT id FROM entries WHERE account_id = ?)`).run(id);
      // a game only this account held, that you gave a status, a date, a rating, notes or a heart,
      // stays in the library with all of that (a copy added by hand, no hours): unlinking a service
      // never deletes your own record of a game. The account's hours, sessions and achievements go.
      const mine = db.prepare(`SELECT g.id, g.title, MIN(e.platform) platform, json_group_array(e.title) originals,
          json_group_array(e.ext_id) ids,
          EXISTS (SELECT 1 FROM entries x WHERE x.game_id=g.id AND x.account_id IS NULL AND x.platform='manual' AND x.excluded=0) manual,
          EXISTS (SELECT 1 FROM entries x WHERE x.game_id=g.id AND (x.account_id IS NULL OR x.account_id<>e.account_id)) survives,
          (g.status <> 'unset' OR g.rating IS NOT NULL OR COALESCE(g.notes, '') <> '' OR g.favorite = 1
            OR g.started_on IS NOT NULL OR g.beaten_on IS NOT NULL OR g.completed_on IS NOT NULL OR g.dropped_on IS NOT NULL
            OR EXISTS (SELECT 1 FROM game_meta m WHERE m.game_id=g.id AND m.locked=1)) marked
        FROM games g JOIN entries e ON e.game_id = g.id AND e.account_id = ?
        GROUP BY g.id`).all(id);
      const now = Date.now();
      for (const g of mine) {
        const played = { steam:'Steam', xbox:'Xbox', psn:'PlayStation Network', nintendo:'Nintendo Switch family' }[g.platform];
        if (g.survives && !(g.manual && played)) continue;
        // A grouped game can have several original names. Preserve a custom
        // title even when all the copies leave with the same account.
        if (!g.survives && !g.marked && JSON.parse(g.originals).some(title => cleanTitle(title) === g.title)) continue;
        const e = manualEntry(db, g.id, now);
        // Only public catalog IDs belong to the retained game. No user IDs,
        // access keys, provider state, history or custom report identifiers.
        const meta = g.manual ? safeJson(e.meta,null) : { played_on: played || SERVICE_NAMES[g.platform] || (g.platform === 'custom' ? String(account.config?.platform_label ?? '').trim() || undefined : g.platform) };
        if (!meta || typeof meta !== 'object' || Array.isArray(meta)) continue;
        if (meta.played_on && g.manual && familyOf(copyPlatform(e,meta)) !== familyOf(g.platform)) continue;
        if (played) {
          const old = meta.catalog_copies?.[g.platform];
          const ids = [...new Set([...(Array.isArray(old) ? old : []), ...JSON.parse(g.ids)])];
          meta.catalog_copies = { ...meta.catalog_copies, [g.platform]:ids };
        }
        db.prepare("UPDATE entries SET meta = ? WHERE id = ?").run(JSON.stringify(meta),e.id);
        if (!g.survives) kept++;
      }
      if (lastHelper) db.prepare("DELETE FROM api_tokens WHERE scope = 'helper'").run();
      reserveAccountId(db,accountWatermark(db));
      unlinkCopyDecisions(db,id);
      db.prepare('DELETE FROM accounts WHERE id = ?').run(id);
      accountChange();
      // ids are reused: an account linked later must not inherit this one's API usage
      db.prepare('DELETE FROM api_usage WHERE account_id = ?').run(id);
      pruneEmptyGames(db);
    });
    sync.forget(id);
    if (lastHelper) await sync.forgetPc?.();
    // (another account's copy of a game may now be the one with no time)
    assumeInStep();
    return { ok: true, kept_games: kept };
  }, { query: { ...versionQuery, if_removal: 'The removal_version from Accounts. Reject stale account history before unlinking.' }, summary: 'Unlink an account and delete its data. Games with personal details, a custom name or a locked match are kept (kept_games) without account hours' });

  r.post('/api/v1/accounts/:id/sync', async (c) => {
    const id = routeId(c.params.id);
    const account = sync.account(id);
    if (!account) throw new HttpError(404, 'Account not found');
    if (sync.waitingForSignIn(account)) throw new HttpError(409, 'Waiting for iCloud Keychain. Try Sync now again later or edit this account to sign in here.');
    if (c.query.wait === 'true' || c.body.wait) return sync.sync(id, 'manual');
    background(sync.sync(id, 'manual'), app.log, 'Sync');
    return { ok: true, started: true };
  }, { summary: 'Sync now (?wait=true to wait for the result)', query: { wait: 'true' } });

  r.post('/api/v1/accounts/:id/report', async (c) => {
    const id = routeId(c.params.id);
    requireReportAccount(sync.account(id));
    const games = c.body.games || c.body.items;
    if (!Array.isArray(games)) throw new HttpError(400, 'games must be an array');
    const items = [];
    games.forEach((g, i) => {
      // entries that are not objects or name no game are skipped (never a game called "undefined")
      if (!g || typeof g !== 'object' || Array.isArray(g)) return;
      const ext = g.id ?? g.ext_id ?? g.title ?? g.name;
      if (ext == null || ext === '') return;
      // an id is text or a number: an object or a list would be stored as "[object Object]" or "",
      // and every report would make another game of it
      if (!['string', 'number'].includes(typeof ext) || !String(ext).trim()) throw new HttpError(400, `games[${i}].id must be text or a number`);
      for (const k of ['playtime_minutes', 'playtime_hours']) {
        const numeric = typeof g[k] === 'number' || (typeof g[k] === 'string' && g[k].trim() !== '');
        if (g[k] != null && !(numeric && Number.isFinite(Number(g[k])) && Number(g[k]) >= 0)) throw new HttpError(400, `games[${i}].${k} must be a non-negative number`);
        const max = k === 'playtime_hours' ? MAX_PLAYTIME_MIN / 60 : MAX_PLAYTIME_MIN;
        if (g[k] != null && Number(g[k]) > max) throw new HttpError(400, `games[${i}].${k} cannot be more than ${max} (a hundred years)`);
      }
      const playtimeMin = g.playtime_minutes != null ? Number(g.playtime_minutes) : g.playtime_hours != null ? Math.round(Number(g.playtime_hours) * 60) : null;
      items.push({
        extId: String(ext),
        title: textOr(g.title) || textOr(g.name) || String(ext),
        playtimeMin,
        lastPlayedAt: toTime(g.last_played_at),
        firstPlayedAt: toTime(g.first_played_at),
        dateAdded: toTime(g.date_added),
        playCount: launchCount(g.play_count),
        recentMin: g.recent_minutes != null ? toInt(g.recent_minutes) : null, // absent = unknown, not zero
        recentWindowDays: clamp(g.recent_days, 14, 1, 365),
        devices: g.device && playtimeMin != null ? { [String(g.device)]: playtimeMin } : undefined,
        coverUrl: textOr(g.cover_url),
        iconUrl: textOr(g.icon_url),
        backfill: !!g.backfill,
      });
    });
    return sync.report(id, items);
  }, { summary: 'Push lifetime totals for an account; deltas become sessions. Optional dates/play counts are used to date history on the first report. A paused custom tracker returns 409. Resend totals after resuming.', body: '{ games: [{ id, title, playtime_minutes, last_played_at?, first_played_at?, date_added?, play_count?, recent_minutes?, recent_days?, device?, cover_url?, backfill? }] }', bigBody: true });

  r.post('/api/v1/accounts/:id/presence', (c) => {
    const a = sync.account(routeId(c.params.id));
    requireReportAccount(a);
    if (c.body.playing === null) throw new HttpError(400, 'Send an empty playing list to stop.');
    const items = arr(c.body.playing, 'playing');
    const playing = [];
    for (const p of items) {
      if (!p || typeof p !== 'object' || Array.isArray(p)) continue;
      const id = p.id ?? p.ext_id ?? p.title;
      if (id == null) continue;
      if (!['string', 'number'].includes(typeof id) || !String(id).trim() || (typeof id === 'number' && !Number.isFinite(id))) {
        throw new HttpError(400, 'Each playing ID must be text or a number.');
      }
      playing.push({ extId: String(id), title: textOr(p.title), device: textOr(p.device) });
    }
    // A nonempty list with no usable observation is not a stop.
    if (items.length && !playing.length) throw new HttpError(400, 'Give a game ID or send an empty playing list to stop.');
    const raw = c.body.interval_sec ?? 120;
    const interval = typeof raw === 'string' && /^\d+$/.test(raw.trim()) ? Number(raw) : raw;
    if (!Number.isInteger(interval) || interval < 1 || interval > 86400) throw new HttpError(400, 'interval_sec must be a whole number of seconds from 1 to 86400.');
    return sync.pushPresence(a, playing, interval);
  }, { summary: 'Push "currently playing" for an account (e.g. from Home Assistant); used to pin sessions to exact times. A paused custom tracker returns 409.', body: '{ playing: [{ id, title?, device? }] (current list for this account, [] to stop), interval_sec? (1 to 86400, default 120) }' });

  r.post('/api/v1/accounts/:id/enrich', async (c) => {
    const a = sync.account(routeId(c.params.id));
    if (!a) throw new HttpError(404, 'Account not found');
    if (sync.waitingForSignIn(a)) throw new HttpError(409, 'Waiting for iCloud Keychain. Try again later or sign in again in Accounts.');
    if (c.body.reset) db.prepare('UPDATE entries SET enriched_at = NULL WHERE account_id = ?').run(a.id);
    const p = sync.enrich(a.id);
    if (c.query.wait === 'true') return (await p) || { updated: 0 };
    background(p, app.log, 'Enrichment');
    return { ok: true, started: true };
  }, {
    summary: 'Fetch achievement times / release dates now to date pre-tracking history, and read due achievements / trophies',
    body: '{ reset?: boolean }', query: { wait: 'true' },
    returns: 'with wait=true: { updated, anchored, remaining (history titles left), achievements: { read, backfilled, pending, played_since, api_calls, retry_in } | undefined }',
  });

  r.post('/api/v1/accounts/:id/licenses', (c) => {
    const a = sync.account(routeId(c.params.id));
    if (!a) throw new HttpError(404, 'Account not found');
    const text = c.rawType === 'csv' ? c.rawBody : c.body.text;
    if (!text || typeof text !== 'string') throw new HttpError(400, 'Send { text } with the table copied from store.steampowered.com/account/licenses');
    return preview(c, () => {
      const res = applyLicenses(db, a.id, text, { settings: settings.all() });
      relearnStyle(db, { settings: settings.all() });
      return res;
    });
  }, { query: { dry_run: 'true = preview only' }, summary: 'Paste Steam\'s licenses page (date added per product) to bound pre-tracking history', body: '{ text } (or the table itself as text/plain)', bodyType: ['text/plain'], bigBody: true });

  r.get('/api/v1/now-playing', () => ctx.nowPlaying(), { summary: 'Games being played now: seen by a platform, or timed with the play timer (source: "timer")' });

  r.post('/api/v1/sync', () => {
    const enabled = db.prepare('SELECT id, platform FROM accounts WHERE enabled = 1').all().filter(a => !providers[a.platform]?.push);
    const ids = enabled.map(a => a.id).filter(id => !sync.onDevice || !sync.waitingForSignIn(sync.account(id)));
    const waiting = enabled.length - ids.length;
    for (const id of ids) background(sync.sync(id, 'manual'), app.log, 'Sync');
    return { ok: true, started: ids.length, ...(waiting ? { waiting } : {}) };
  }, { summary: 'Sync all enabled accounts now' });

  r.get('/api/v1/syncs', (c) => {
    const where = []; const args = [];
    if (c.query.account_id) { where.push('s.account_id = ?'); args.push(toInt(c.query.account_id)); }
    return db.prepare(`SELECT s.*, a.name account_name, a.platform FROM syncs s LEFT JOIN accounts a ON a.id = s.account_id ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY s.id DESC LIMIT ?`)
      .all(...args, clamp(c.query.limit, 50, 1, 500)).map((r) => ({ ...r, details: r.details ? JSON.parse(r.details) : null }));
  }, { summary: 'Sync history', query: { account_id: '', limit: '' } });
}
