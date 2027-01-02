// Import, export, Yamtrack, backups and the brief.
import { asBefore } from '../../services/filecopies.js';
import { tx, libraryLease } from '../../db.js';
import { DatabaseSync } from 'node:sqlite';
import { takeSecrets } from '../../services/secrets.js';
import { restoreHandler } from '../../services/restore.js';
import fs from 'node:fs';
import { validateSettings } from '../../services/settings.js';
import { pipeline } from 'node:stream';
import zlib from 'node:zlib';
import os from 'node:os';
import { createHash, randomUUID } from 'node:crypto';
import { dataVersion } from '../../services/stats.js';
import path from 'node:path';
import { personalSheet } from '../../services/spreadsheet.js';
import { importRows, describeFile, plainTitles, exportChunks, parseCsv, COUNTING_SETTINGS } from '../../services/importer.js';
import { relearnStyle } from '../../services/inference.js';
import { reconcileAssumed } from '../../services/assumed.js';
import { readZip, isZip } from '../../services/zip.js';
import { gameTrackTables, importGameTrack, isGameTrackTable } from '../../services/gametrack.js';
import { importYamtrack, yamtrackRows, yamtrackCsv, YamtrackError } from '../../services/yamtrack.js';
import { ryotHistory } from '../../services/ryotexport.js';
import { parseDate } from '../../services/statusdates.js';
import { importTrueAchievements, isTrueAchievements } from '../../services/trueachievements.js';
import { backupVersion, snapshotAsync, isBackupName, isPacked, unpackedName } from '../../services/backup.js';
import { brief } from '../../services/brief.js';
import { HttpError, prepared } from '../../util.js';
import { fulfilWishes } from '../../services/status.js';
import { appCsv, appFile, appFiles, appHeader, appJson } from '../../services/launchers.js';
import { normalizeTitle } from '../../services/titles.js';
import { BRAND } from '../../brand.js';
import { recentFromDay } from './common.js';

/** Registers this file's routes on r, in the order they have always had. */
export function register(r, app, ctx) {
  const { dry, copyBeforeImport, db, settings, canDownload, NEEDS_PASSWORD } = ctx;

  // A confirmation belongs to the file and the library the person reviewed.
  // Keep only short-lived references and digests, never a copy of the upload.
  const reviews = new Map();
  const stale = () => { throw new HttpError(412, 'This preview is out of date. No games were imported. Preview again to check what will change.'); };
  const fingerprint = c => createHash('sha256')
    .update(JSON.stringify([c.req.url.split('?')[0], c.rawType])).update(c.rawBuffer).digest('hex');
  // Count what Library counts. A file can contain multiple copies of a game,
  // excluded hours or a replay of sessions the library already has.
  const totals = () => db.prepare(`SELECT COUNT(DISTINCT game_id) games,
    COALESCE(SUM(CASE WHEN excluded=0 THEN playtime_min END),0) minutes,
    COALESCE(SUM(CASE WHEN excluded=1 THEN playtime_min END),0) excluded_minutes
    FROM entries`).get();
  // Equal totals can hide a replacement game, a different console or a
  // reassigned account. These temporary markers survive background
  // enrichment and roll back with dry runs. External commits have their own
  // SQLite version since another connection does not run our temp triggers.
  const targetVersion = () => JSON.stringify(prepared(db, `SELECT titles, copies, import_keys,
    (SELECT data_version FROM pragma_data_version) external FROM temp.play_state`).get());
  const importQuery = {
    dry_run: 'true previews changes and returns preview_id',
    if_preview: 'Send preview_id to confirm the same file against the same library. A stale preview returns 412.',
  };
  // The server writes on its own too: game details from IGDB, achievements, a sync that found nothing
  // new. For minutes after an update or a large import that is every second, and no preview would
  // live long enough to be confirmed. So a write in between only makes it look again: the preview
  // stands while the import would still do what it said to the games and hours.
  const DETAILS = /^(titles|unread_columns|style_relearned|details_filled|synced_updated|unchanged|matches|statuses|dates|ratings|covers|notes|anchors|anchored_entries|estimated_minutes|undated_minutes|achievement.*)$/;
  const promised = (result) => createHash('sha256').update(JSON.stringify(result, (k, v) => (DETAILS.test(k) ? undefined : v))).digest('hex');
  async function importBatch(c, apply, needsCopy = true) {
    const preview = dry(c);
    const id = c.query.if_preview;
    const ticket = reviews.get(id);
    if (id !== undefined && (preview || !ticket || ticket.until <= Date.now() || ticket.digest !== fingerprint(c))) stale();
    const sameLibrary = ticket?.sameLibrary ?? libraryLease(db);
    let reviewedTargets;
    const run = (options, check) => tx(db, () => {
      const current = !ticket || (reviews.get(id) === ticket && ticket.until > Date.now());
      const same = !ticket || ticket.version === dataVersion(db);
      if (!current || !sameLibrary() || (ticket && ticket.targets !== targetVersion())) stale();
      if (check && same) return null;
      // Capture the identity under the same lock as the preview itself.
      if (preview) reviewedTargets = targetVersion();
      const before = totals();
      const out = apply();
      fulfilWishes(db);
      const result = { ...out, library: { before, after: totals() } };
      if (!same && ticket.promised !== promised(result)) stale();
      return result;
    }, options);
    // looked at before the safety copy, so that one that can't be confirmed never rotates a copy out
    if (ticket) run({ preview: true }, true);
    const backup = !preview && needsCopy ? await copyBeforeImport(c) : null;
    const result = run({ preview });
    if (!preview) {
      reviews.clear();
      return { ...result, ...(backup ? { backup: backup.name } : {}) };
    }
    const previewId = randomUUID();
    if (reviews.size >= 16) reviews.delete(reviews.keys().next().value);
    reviews.set(previewId, {
      digest: fingerprint(c), until: Date.now() + 15 * 60_000, version: dataVersion(db),
      promised: promised(result), sameLibrary, targets: reviewedTargets,
    });
    return { ...result, dry_run:true, preview_id:previewId };
  }

  // ---------- import / export / backup ----------
  r.post('/api/v1/import', async (c) => {
    let rows;
    const other = c.rawType === 'csv' ? null : appJson(c.body); // Lutris, NX Activity Log, Savepoint, Slaanesh
    if (other) return importApp(c, other);
    if (isGameTrackTable(c.rawType === 'csv' ? c.rawBody : typeof c.body?.csv === 'string' ? c.body.csv : '')) {
      throw new HttpError(400, 'This is one table of a GameTrack export. Choose the ZIP file GameTrack made instead, or all the files in its folder at once, so hours, dates and achievements come in together.');
    }
    if (c.rawType === 'csv') rows = plainTitles(c.rawBody) || parseCsv(appHeader(c.rawBody));
    else if (Array.isArray(c.body)) rows = c.body;
    else if (Array.isArray(c.body.games)) rows = c.body.games;
    else if (typeof c.body.csv === 'string') rows = plainTitles(c.body.csv) || parseCsv(appHeader(c.body.csv));
    else throw new HttpError(400, 'No list of games found in this file. It has to be a CSV with a title column, or JSON with a list of games ([...] or { "games": [...] }).');
    // ENGINE-12: a file with no title column imported nameless rows under whatever came first
    if (rows.length && !rows.some((x) => x && typeof x === 'object' && ['title', 'name', 'game'].some((k) => k in x))) {
      throw new HttpError(400, `This file has no title column. Its first line has to name the columns, with "title" over the games. "How to format a spreadsheet" in Settings › Import shows an example.`);
    }
    // a CSV another app wrote (Playnite, GOG Galaxy's export script, Grouvee, HowLongToBeat) means other things by its columns
    const known = c.rawType === 'csv' || typeof c.body?.csv === 'string' ? appCsv(rows) : null;
    if (known) return importApp(c, known);
    // (Vestigo's own CSV already says everything its own way)
    const typed = (c.rawType === 'csv' || typeof c.body?.csv === 'string') && !(rows[0] && 'vestigo_group' in rows[0]);
    const sheet = typed ? personalSheet(rows) : { rows, warnings: [] };
    rows = sheet.rows;
    const ownExport = c.body?.format === 'playtracker-export';
    const out = await importBatch(c, () => {
      // An empty library takes the settings its numbers rest on from our own export: hours assumed for
      // games with no time, the limits history is dated under. Any other library keeps its own.
      const said = ownExport && c.body.settings && typeof c.body.settings === 'object' && !db.prepare('SELECT 1 FROM entries LIMIT 1').get() ? c.body.settings : {};
      const stored = new Set(db.prepare('SELECT key FROM settings').all().map((x) => x.key));
      const carried = validateSettings(Object.fromEntries(COUNTING_SETTINGS.filter((k) => Object.hasOwn(said, k) && !stored.has(k)).map((k) => [k, said[k]])));
      const taken = carried.errors.length ? {} : carried.values;
      const res = importRows(db, rows, { settings: { ...settings.all(), ...taken }, ownExport });
      if (sheet.warnings.length) res.warnings = [...sheet.warnings, ...(res.warnings || [])];
      if (Object.keys(taken).length) {
        res.settings = Object.keys(taken);
        if (!dry(c)) {
          settings.set(taken);
          // (copies with achievements and no time get their estimate again at once; a synced copy, when its account is signed in again)
          if (taken.assumed_hours === true) res.assumed = reconcileAssumed(db, settings, { log: app.log });
        }
      }
      res.style_relearned = relearnStyle(db, { settings: settings.all(), log: app.log?.scoped?.('inference') });
      return dry(c) ? { ...res, ...describeFile(rows) } : res;
    }, rows.length > 0).catch((e) => { settings.cache = null; throw e; });
    return out;
  }, { query: importQuery, summary: 'Import games/history (CSV or JSON). Joins what is here: synced games keep their platform totals and gain dates / exact past sessions; manual and imported games are updated; empty details are filled, never overwritten. A copy of the library is saved first (backups/vestigo-before-import-…, the newest 3 kept); if it cannot be, nothing is imported.', body: 'CSV text or { games: [{ title, platform?, playtime_minutes|playtime_hours, last_played?, status?, rating?, notes?, sessions?: [{ date|started_at, minutes }] }] }', bodyType: ['text/csv'], bigBody: true });

  // (left_out: owned or listed there, and never played)
  const importApp = (c, { rows: all, source_app, counts, left_out: unplayed, notes: said, unread = 0, once = false, place = null, person, store }) => importBatch(c, () => {
    // a timer beside the game times what an account may already count, whatever console the file names
    const counted = once ? new Set(db.prepare('SELECT DISTINCT g.title FROM entries e JOIN games g ON g.id = e.game_id WHERE e.account_id IS NOT NULL AND e.playtime_min > 0').all().map((g) => normalizeTitle(g.title))) : null;
    const placed = place?.(db, all); // (a game an account counts under another name)
    const rows = placed ? placed.rows : counted ? all.filter((x) => !counted.has(normalizeTitle(x.title))) : all;
    const twice = placed ? 0 : all.length - rows.length;
    const left_out = unplayed + twice;
    const notes = twice ? [...said, `${twice} ${twice === 1 ? 'game was' : 'games were'} left out, because an account in Vestigo already counts ${twice === 1 ? 'its' : 'their'} hours.`] : placed ? [...placed.notes, ...said] : said;
    if (person && !dry(c)) { db.prepare("INSERT OR REPLACE INTO settings(key, value) VALUES ('galaxy_person', ?)").run(JSON.stringify(person)); settings.cache = null; }
    const res = importRows(db, asBefore(db, rows, source_app), { settings: settings.all(), app: counts ? source_app : null });
    placed?.then?.();
    // (a game whose hours an account has: nothing of it is a row here, and it was read all the same)
    if (placed?.counted) { res.games += placed.counted; res.merged_synced += placed.counted; }
    res.style_relearned = relearnStyle(db, { settings: settings.all(), log: app.log?.scoped?.('inference') });
    return { ...res, source_app, ...(store ? { store } : {}), left_out, notes, skipped: res.skipped + unread, ...(dry(c) ? { titles: describeFile(rows).titles } : {}) };
  }, all.length > 0);

  // several files, or a folder, as a browser read them: { files: [{ name, text }] }
  const sentFiles = (c) => {
    let body; try { body = JSON.parse(c.rawBuffer.toString('utf8')); } catch { body = null; }
    const files = body?.files;
    if (!Array.isArray(files) || !files.length || files.some((f) => typeof f?.name !== 'string' || (typeof f.text !== 'string' && typeof f.base64 !== 'string'))) {
      throw new HttpError(400, 'Send a .zip, or { files: [{ name, text }] } with each file\'s folders in its name (base64 instead of text for a database)');
    }
    return { store: body.store, profile: body.profile, files: files.map((f) => (typeof f.text === 'string' ? { name: f.name, text: f.text } : appFile(f.name, Buffer.from(f.base64, 'base64')))) };
  };

  r.post('/api/v1/import/apps', (c) => {
    const buf = c.rawBuffer;
    const { files, store, profile } = isZip(buf) ? { files: [...readZip(buf, { maxFiles: 20_000 })].map(([name, data]) => appFile(name, data)) } : sentFiles(c);
    const data = appFiles(files, { person: settings.get('galaxy_person'), store, profile });
    if (data.profiles) {
      if (!dry(c)) throw new HttpError(400, 'Choose a Galaxy profile and preview its games first.');
      return { ...data, dry_run: true };
    }
    return importApp(c, data);
  }, {
    query: importQuery, bigBody: true, binary: true,
    summary: 'Import the play time another app keeps in files: RetroArch runtime logs (.lrtl), Batocera / EmulationStation / ES-DE gamelist.xml, LaunchBox Data/Platforms/*.xml, Heroic\'s folder, Cemu settings.xml, Prism Launcher / MultiMC instance.cfg, the play times of PCSX2, DuckStation, Dolphin, PPSSPP, RPCS3 and OpenEmu, LiveSplit splits (.lss), the report Activision sends of your Call of Duty matches (.html), World of Warcraft add-ons (SavedVariables of Broker Played Time, SavedInstances and DataStore), and the databases of GOG Galaxy, Gaming Gaiden, Onion and the PlayTime plugin of the Steam Deck. Which app it is, is read from the files. Games with no play, status or favourite are left out. (CSVs from Playnite, the GOG Galaxy export script, Grouvee, Gamery and HowLongToBeat, and JSON from Lutris, NX Activity Log, Vaultime and GameDiary, go to POST /import.)',
    body: 'a .zip of the folder, or { files: [{ name: "logs/Snes9x/Game.lrtl", text }] } (base64 instead of text for a database). Add store: "gog" to the JSON body for GOG games only from Heroic, Lutris pga.db or GOG Galaxy. If a preview returns profiles, preview again with profile set to the chosen key.',
    returns: 'the import summary plus { source_app, left_out (games with nothing to import), notes: [text], backup? }',
  });

  r.post('/api/v1/import/gametrack', async (c) => {
    const buf = c.rawBuffer;
    // (an export that was unpacked is a folder of the same tables)
    const unpacked = !isZip(buf) && /^\s*\{/.test(buf.toString('latin1', 0, 64));
    if (!unpacked && !isZip(buf)) throw new HttpError(400, 'Upload the GameTrack export .zip (Settings → Export in GameTrack)');
    const tables = gameTrackTables(unpacked ? sentFiles(c).files.map((f) => [f.name, f.text]) : readZip(buf));
    const out = await importBatch(c, () => importGameTrack(db, tables, { settings: settings.all() }));
    // games given GameTrack's IGDB entry: their details are fetched now, not at the next hourly check
    if (out.matches && !out.dry_run) app.igdb?.kick?.();
    return out;
  }, { query: importQuery, summary: 'Import a GameTrack export ZIP: unlock times date synced history, untracked hours become history, statuses/ratings/covers fill gaps. A copy of the library is saved first (backups/vestigo-before-import-…, the newest 3 kept); if it cannot be, nothing is imported', body: 'the .zip file (Content-Type: application/zip), or its tables as { files: [{ name: "games.csv", text }] }', bodyType: ['application/zip', 'application/json'], bigBody: true, binary: true });

  r.post('/api/v1/import/yamtrack', async (c) => {
    const text = c.rawType === 'csv' ? c.rawBody : typeof c.body?.csv === 'string' ? c.body.csv : null;
    if (text == null) throw new HttpError(400, 'Send the Yamtrack CSV (Content-Type: text/csv)');
    const out = await importBatch(c, () => {
      const res = importYamtrack(db, text, { settings: settings.all() });
      res.style_relearned = relearnStyle(db, { settings: settings.all(), log: app.log?.scoped?.('inference') });
      return res;
    });
    if (out.matches && !out.dry_run) app.igdb?.kick?.();
    return out;
  }, {
    query: importQuery, bodyType: ['text/csv'], bigBody: true,
    summary: 'Import a Yamtrack CSV export (Settings › Import / Export in Yamtrack). Its games join the library like any import (time only grows, empty status / rating / notes filled, untracked hours become dated history); Yamtrack\'s IGDB ids match games IGDB has not. Other media are skipped. A copy of the library is saved first.',
    body: 'the CSV text (Content-Type: text/csv)',
    returns: 'the import summary plus { yamtrack_rows, yamtrack_games, other_media, matches, backup? }',
  });

  r.post('/api/v1/import/trueachievements', async (c) => {
    if (!isTrueAchievements(c.body)) throw new HttpError(400, 'Send the TrueAchievements collection the TrueAchievements tool copied ({ source: "trueachievements", games: [...] })');
    // ENGINE-12: a file from a newer version of the tool may mean something else by its fields
    if (Number(c.body.version) > 1) throw new HttpError(400, `This TrueAchievements file was made by a newer version of the tool (version ${Number(c.body.version)}). Update ${BRAND.name}, then import it again.`);
    const out = await importBatch(c, () => {
      const res = importTrueAchievements(db, c.body, { settings: settings.all() });
      if (res.import) res.style_relearned = relearnStyle(db, { settings: settings.all(), log: app.log?.scoped?.('inference') });
      // (the games it brought back have no time: with "Assume their hours" on they get an estimate,
      // now for those IGDB already knows, after the next IGDB lookup for the rest)
      res.assumed = reconcileAssumed(db, settings, { log: app.log });
      return res;
    });
    if (out.created && !out.dry_run) app.igdb?.kick?.();
    return out;
  }, {
    query: importQuery, bigBody: true,
    summary: 'Import your TrueAchievements game collection (copied with public/tools/trueachievements.js). Xbox titles your account syncs gain unlock times and achievements the platform has not listed; played games Xbox no longer lists (its 1000-title limit) become imported Xbox copies with their achievements and time played. A copy of the library is saved first.',
    body: '{ source: "trueachievements", games: [{ title, platform, achievements_won, gamerscore_won, minutes, started, last_win, achievements: [{ ta_id, name, points, unlocked, unlocked_at }] }] }',
    returns: '{ games, matched, matched_by_title, matched_by_score, joined_imported?, created, joined, skipped, achievements_imported, achievements_matched, achievements_updated, history_minutes, created_titles, import, backup? }',
  });

  r.get('/api/v1/export/yamtrack', (c) => {
    const rows = yamtrackRows(db, { salt: app.yamtrack?.salt?.() || '' });
    c.stream(200, 'text/csv; charset=utf-8', { 'Content-Disposition': 'attachment; filename="vestigo-yamtrack.csv"' });
    c.res.end(yamtrackCsv(rows));
    return undefined;
  }, { summary: 'Your games as a CSV Yamtrack imports (Import › Yamtrack there): one row per game, time from every platform added up, IGDB ids where matched, manual entries otherwise', returns: 'text/csv' });

  r.get('/api/v1/export/ryot', (c) => {
    const since = parseDate(c.query.since || null, { what: 'since', now: Date.now() + 86_400_000 }); // (it can be tomorrow already where you are)
    if (since && since.length < 10) throw new HttpError(400, 'since must be a full day, like 2026-12-31');
    const { items } = ryotHistory(db, { recentFrom: recentFromDay(), since });
    c.stream(200, 'application/json; charset=utf-8', { 'Content-Disposition': `attachment; filename="vestigo-ryot${since ? `-since-${since}` : ''}.json"` });
    c.res.end(JSON.stringify(items, null, 2));
    return undefined;
  }, { summary: 'Your games in Ryot\'s Media history format (Settings › Import data › Media history (JSON) there): status, time, the dates you set, rating and notes. Only games with an IGDB match; importing it twice adds the history twice, so a later file can hold only what is new since a day', query: { since: 'YYYY-MM-DD: only games added, finished, dropped, played or rated from this day on (left out: everything)' }, returns: '[{ title, entitySchemaSlug, providerSlug, externalId, events: [{ eventSchemaSlug, occurredAt, properties }] }]' });

  // the automatic send to your Yamtrack server
  const ytFail = (err) => { if (err instanceof YamtrackError) throw new HttpError(err.status || 502, err.message); throw err; };
  r.get('/api/v1/yamtrack/status', () => app.yamtrack.status(), {
    summary: 'The Yamtrack send: whether it is set up and on, the last send, and how many games changed since',
    returns: '{ configured, auto, url, username, password_set, last: { at, ok, sent, reason, error?, titles? } | null, pending, busy }',
  });
  r.post('/api/v1/yamtrack/test', (c) => {
    // details sent with it are tried as they are, nothing saved: the form saves them only once they work
    const b = c.body && typeof c.body === 'object' ? c.body : {};
    const given = ['yamtrack_url', 'yamtrack_username', 'yamtrack_password'].some((k) => k in b)
      ? { url: String(b.yamtrack_url ?? '').trim(), username: String(b.yamtrack_username ?? '').trim(), password: String(b.yamtrack_password ?? '') } : null;
    if (given?.url) {
      const v = validateSettings({ yamtrack_url: given.url }); // the address as saving would read it
      if (v.errors.length) throw new HttpError(400, v.errors.join('; '));
      given.url = v.values.yamtrack_url;
    }
    return app.yamtrack.test(given).catch(ytFail);
  }, { summary: 'Sign in to Yamtrack with the saved address, username and password, or with the ones sent (nothing is saved)', body: '{ yamtrack_url?, yamtrack_username?, yamtrack_password? } (left out: the saved ones)', returns: '{ ok, url }' });
  r.post('/api/v1/yamtrack/send', async (c) => {
    await app.yamtrack.send({ all: c.query.all === 'true' || c.query.all === '1', reason: 'manual' }).catch(ytFail);
    return app.yamtrack.status();
  }, { summary: 'Send the games that changed since the last send to Yamtrack now (?all=true: every game). Yamtrack imports them in the background, merging into what it has.', query: { all: 'true = every game' } });

  // your public GameTrack profile: finishes, their dates and ratings, and what you are playing
  r.get('/api/v1/gametrack/status', () => app.gametrack.status(), {
    summary: 'Your GameTrack profile: whether one is set (setting gametrack_username), how the last look went and what it last brought',
    returns: '{ configured, username, profile_url, last: { at, ok, error?, finished, playing, missing (games on it that are not here), missing_titles, news: { at, games, statuses, dates, ratings, titles } | null } | null, busy }',
  });
  r.post('/api/v1/gametrack/check', (c) => app.gametrack.check(c.body?.username), {
    summary: 'Read a public GameTrack profile and say what it would fill in. Nothing is changed or saved.', body: '{ username }',
    returns: '{ username, finished, playing, games, statuses, dates, ratings, titles, missing, missing_titles }',
  });
  r.post('/api/v1/gametrack/read', async () => {
    await app.gametrack.read();
    return app.gametrack.status();
  }, { summary: 'Read your GameTrack profile now. Empty statuses, finish dates and ratings are filled in, and a game you were playing that you finished there since moves to Beaten. No hours and no games are added.' });

  r.get('/api/v1/export', async (c) => {
    const csv = c.query.format === 'csv';
    c.stream(200, csv ? 'text/csv; charset=utf-8' : 'application/json', { 'Content-Disposition': `attachment; filename="vestigo-export.${csv ? 'csv' : 'json'}"` });
    // a cancelled download ends the loop, which closes the generator and releases its statement
    // (left open, it blocks backups and WAL checkpoints on the shared connection)
    for (const chunk of exportChunks(db, csv ? 'csv' : 'json')) {
      if (c.res.destroyed) break;
      if (!c.res.write(chunk) && !c.res.destroyed) {
        await new Promise((r) => {
          const done = () => { c.res.off('drain', done); c.res.off('close', done); r(); };
          c.res.on('drain', done);
          c.res.on('close', done);
        });
      }
    }
    if (!c.res.destroyed) c.res.end();
    return undefined;
  }, {
    summary: 'Export everything (streamed JSON, or ?format=csv)', query: { format: 'json|csv' },
    returns: 'JSON: { format, version, app, exported_at, games: [{ title, platform, account, playtime_minutes, …, sessions, achievements?: [{ id, name, unlocked, unlocked_at, rarity?, points?, grade? }] }] } '
      + '(achievements only on entries that have them; importing ignores them - they come back from the platform). CSV: unchanged columns.',
  });

  // Share only an independent snapshot on the phone. Local recovery
  // backups must stay usable, including their original account sign-ins.
  async function download(c, source, filename, checkSource = () => {}) {
    // Each download owns its snapshot and .partial, even across simultaneous server instances.
    const tmp = path.join(os.tmpdir(), `${BRAND.backupStem}-backup-${randomUUID()}.db`);
    // a read-only connection of its own: SQLite refuses VACUUM while a statement is running on the
    // app's connection (an export still downloading); either way it copies one consistent snapshot.
    // Made in a worker thread and streamed from disk: the server neither waits nor holds the copy in memory.
    // the copy is removed however the download ends, even when it is cancelled while being made
    const drop = () => {
      for (const suffix of ['', '-wal', '-shm']) fs.unlink(tmp + suffix, () => {});
    };
    let gone = false;
    c.res.on('close', () => { gone = true; });
    let bytes;
    try {
      bytes = await snapshotAsync({ db, dbFile: source, dest: tmp });
      checkSource();
      if (app.runtime === 'ios') {
        const copy = new DatabaseSync(tmp, /** @type {any} */ ({ uncounted: true }));
        try {
          takeSecrets(copy, { sharing: true });
          copy.exec('VACUUM');
          copy.exec('PRAGMA wal_checkpoint(TRUNCATE)');
        } finally { copy.close(); }
        bytes = fs.statSync(tmp).size;
      }
    } catch (err) { drop(); throw err; }
    if (gone || c.res.destroyed) { drop(); return undefined; }
    c.stream(200, 'application/vnd.sqlite3', {
      ...(app.runtime === 'ios' ? { 'X-Vestigo-Sign-Ins': 'removed' } : {}),
      'Content-Disposition': `attachment; filename="${filename}"`, 'Content-Length': bytes,
    });
    pipeline(fs.createReadStream(tmp), c.res, drop);
    return undefined;
  }
  r.get('/api/v1/backup', (c) => {
    if (!canDownload(c)) throw new HttpError(403, NEEDS_PASSWORD);
    return download(c, app.dbFile, `${BRAND.backupStem}-${new Date().toISOString().slice(0, 10)}.db`);
  }, { summary: 'Download a consistent SQLite backup' });

  // automatic backups kept on the server (see services/backup.js)
  const backups = () => { if (!app.backups) throw new HttpError(404, 'Backups are not available'); return app.backups; };
  const backupFile = (name) => {
    const b = backups();
    if (!isBackupName(name) || !b.dir) throw new HttpError(404, 'No such backup');
    const file = path.join(b.dir, name);
    if (!fs.existsSync(file)) throw new HttpError(404, 'No such backup');
    return file;
  };
  r.post('/api/v1/backups/:name/restore', restoreHandler(app, backupFile, canDownload, ctx.dry), {
    summary: 'Preview a saved library first, then replace game records with the preview token. Keeps linked accounts and settings.',
    query: { dry_run:'true for preview', if_version:'read_version from the backup list' }, body:'{ token?: string }',
  });
  r.get('/api/v1/backups', (c) => ({ ...backups().status(), can_download: canDownload(c) }), {
    summary: 'Automatic backups: schedule, folder and the files kept',
    returns: '{ enabled, mode, time, keep, dir, count, total_bytes, last, next_at, can_download (false without a password, away from this machine), last_error: { at, message } | null, files: [{ name, kind: scheduled|before-upgrade|before-import|before-restore|icloud, at, bytes, version (delete), read_version (download and restore) }] }',
  });
  r.post('/api/v1/backups', () => {
    const b = backups();
    if (!b.dir) throw new HttpError(409, 'Backups need a database file (this instance runs in memory)');
    if (b.running) throw new HttpError(409, 'A backup is already running');
    return b.runAsync({ reason: 'manual' });
  }, { summary: 'Make a backup now (kept with the scheduled ones), compressed', returns: '{ name, bytes, removed: [names] }' });
  r.get('/api/v1/backups/:name', (c) => {
    if (!canDownload(c)) throw new HttpError(403, NEEDS_PASSWORD);
    const file = backupFile(c.params.name);
    const check = st => {
      if (!st || (c.query.if_version !== undefined && c.query.if_version !== backupVersion(c.params.name,st,true)))
        throw new HttpError(409, 'This backup changed. Choose a copy from the updated list.');
    };
    if (app.runtime === 'ios') {
      const checkSource = () => check(fs.statSync(file,{throwIfNoEntry:false}));
      checkSource();
      return download(c,file,c.params.name,checkSource);
    }
    // Verify and stream the same open file, even if rotation reuses the name.
    const fd = fs.openSync(file,'r');
    try {
      const st = fs.fstatSync(fd);
      check(st);
      // a compressed copy goes out unpacked: the .db a restore by hand, or another tool, wants
      if (isPacked(file)) {
        c.stream(200, 'application/vnd.sqlite3', { 'Content-Disposition': `attachment; filename="${unpackedName(c.params.name)}"` });
        pipeline(fs.createReadStream(file,{fd}),zlib.createGunzip(),c.res,(err) => { if (err) app.log?.warn(`Backup ${c.params.name} was not sent whole: ${err.message}`); });
        return undefined;
      }
      c.stream(200, 'application/vnd.sqlite3', { 'Content-Disposition': `attachment; filename="${c.params.name}"`, 'Content-Length': st.size });
      pipeline(fs.createReadStream(file,{fd}),c.res,() => {});
    } catch (err) { fs.closeSync(fd); throw err; }
    return undefined;
  }, { summary: 'Download one kept backup (as a .db, also when it is kept compressed)', query:{ if_version:'read_version from the backup list' } });
  r.delete('/api/v1/backups/:name', (c) => {
    const file = backupFile(c.params.name);
    if (c.query.if_version !== undefined && c.query.if_version !== backupVersion(c.params.name, fs.statSync(file))) {
      throw new HttpError(409, 'This backup changed. Nothing was deleted. Check the updated list before trying again.');
    }
    fs.unlinkSync(file);
    return { ok: true };
  }, { summary: 'Delete one kept backup', query: { if_version: 'File version from the backup list' } });

  r.get('/api/v1/summary/brief', () => brief(db) || { minutes: 0, parts: [], text: null }, {
    summary: "Home's opening line: the last 7 days (today included) set against your usual week, in words, with the games behind it (tracked play only)",
    returns: '{ day, minutes, days: [{ day, minutes }] (the last 7, oldest first), usual_week_minutes | null (the average of up to 8 weeks before; null under 2 weeks of tracking), usual_day_minutes | null, '
      + 'compare: far_below|below|usual|above|far_above|null, games_played, games: [{ game_id, title, minutes }] (top 5), today: { minutes, game_id?, title? }, last_played: { game_id, title, day } | null, '
      + 'parts: [text | { b: a figure } | { g: game id, t: title }], plain_parts (the same without the comparison), text (null before anything is tracked), '
      + 'last_year: { from, to, minutes, game_id, title, game_minutes, estimated, parts } | null (the same 7 days a year ago, when one game held an hour of them; estimated history said with "about") }',
  });
}
