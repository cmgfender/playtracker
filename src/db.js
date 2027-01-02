// @ts-check
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { normalizeTitle, importedAccount, TITLE_RULES } from './services/titles.js';
import { playedOn } from './services/playedon.js';
import { canonicalPlatform, rememberSeparatePlays, repairPlatforms } from './services/platforms.js';
import { BRAND } from './brand.js';
import { FIRST_DATE } from './util.js';
import { SMALL } from './services/small.js';
import { lastCheck, checked } from './services/filecheck.js';
import { env } from './env.js';
import { trackHoldings } from './services/holdings.js';

/** Shipped steps never change (test/migrations-order.test.js), so their text is not type-checked. @type {any[]} */
export const MIGRATIONS = [
  // 1: initial schema
  `
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

  CREATE TABLE accounts (
    id INTEGER PRIMARY KEY,
    platform TEXT NOT NULL,
    name TEXT NOT NULL,
    config TEXT NOT NULL DEFAULT '{}',
    state TEXT NOT NULL DEFAULT '{}',
    enabled INTEGER NOT NULL DEFAULT 1,
    schedule TEXT,
    last_sync_at INTEGER,
    next_sync_at INTEGER,
    last_status TEXT,
    last_error TEXT,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE games (
    id INTEGER PRIMARY KEY,
    title TEXT NOT NULL,
    norm_title TEXT NOT NULL,
    cover_url TEXT,
    status TEXT NOT NULL DEFAULT 'unset',
    rating INTEGER,
    notes TEXT,
    favorite INTEGER NOT NULL DEFAULT 0,
    hidden INTEGER NOT NULL DEFAULT 0,
    merge_locked INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX games_norm ON games(norm_title);

  CREATE TABLE entries (
    id INTEGER PRIMARY KEY,
    account_id INTEGER REFERENCES accounts(id) ON DELETE CASCADE,
    game_id INTEGER NOT NULL REFERENCES games(id),
    platform TEXT NOT NULL,
    ext_id TEXT NOT NULL,
    title TEXT NOT NULL,
    icon_url TEXT,
    cover_url TEXT,
    playtime_min INTEGER NOT NULL DEFAULT 0,
    last_played_at INTEGER,
    first_seen_at INTEGER NOT NULL,
    last_synced_at INTEGER,
    excluded INTEGER NOT NULL DEFAULT 0,
    meta TEXT NOT NULL DEFAULT '{}'
  );
  CREATE UNIQUE INDEX entries_account_ext ON entries(account_id, ext_id) WHERE account_id IS NOT NULL;
  CREATE UNIQUE INDEX entries_local_ext ON entries(platform, ext_id) WHERE account_id IS NULL;
  CREATE INDEX entries_game ON entries(game_id);

  CREATE TABLE syncs (
    id INTEGER PRIMARY KEY,
    account_id INTEGER REFERENCES accounts(id) ON DELETE CASCADE,
    trigger TEXT NOT NULL DEFAULT 'manual',
    started_at INTEGER NOT NULL,
    finished_at INTEGER,
    status TEXT NOT NULL DEFAULT 'running',
    initial INTEGER NOT NULL DEFAULT 0,
    games_seen INTEGER NOT NULL DEFAULT 0,
    games_changed INTEGER NOT NULL DEFAULT 0,
    games_new INTEGER NOT NULL DEFAULT 0,
    sessions_created INTEGER NOT NULL DEFAULT 0,
    minutes_added INTEGER NOT NULL DEFAULT 0,
    baseline_minutes INTEGER NOT NULL DEFAULT 0,
    error TEXT
  );
  CREATE INDEX syncs_account ON syncs(account_id, started_at);

  CREATE TABLE snapshots (
    id INTEGER PRIMARY KEY,
    entry_id INTEGER NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
    sync_id INTEGER REFERENCES syncs(id) ON DELETE SET NULL,
    taken_at INTEGER NOT NULL,
    playtime_min INTEGER NOT NULL
  );
  CREATE INDEX snapshots_entry ON snapshots(entry_id, taken_at);

  -- kind = 'play'     : real play detected in [window_start, window_end]
  -- kind = 'baseline' : pre-existing playtime at first sight (mass import) - counts
  --                     toward lifetime totals but never toward period stats
  CREATE TABLE sessions (
    id INTEGER PRIMARY KEY,
    entry_id INTEGER NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
    sync_id INTEGER REFERENCES syncs(id) ON DELETE SET NULL,
    source TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'play',
    minutes INTEGER NOT NULL,
    window_start INTEGER,
    window_end INTEGER,
    started_at INTEGER,
    ended_at INTEGER,
    note TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX sessions_entry ON sessions(entry_id);
  CREATE INDEX sessions_window ON sessions(kind, window_end);

  CREATE TABLE api_tokens (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    prefix TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    last_used_at INTEGER
  );

  CREATE TABLE login_sessions (
    token_hash TEXT PRIMARY KEY,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  );

  CREATE TABLE dismissed_duplicates (
    key TEXT PRIMARY KEY,
    created_at INTEGER NOT NULL
  );
  `,
  // 2: scale - indexed sort key, per-day/per-hour rollups maintained via a trigger-fed queue
  `
  ALTER TABLE sessions ADD COLUMN sort_time INTEGER GENERATED ALWAYS AS (COALESCE(ended_at, window_end, created_at)) VIRTUAL;
  DROP INDEX IF EXISTS sessions_window;
  DROP INDEX IF EXISTS sessions_entry;
  CREATE INDEX sessions_entry_kind_time ON sessions(entry_id, kind, sort_time);
  CREATE INDEX sessions_kind_time ON sessions(kind, sort_time);
  CREATE INDEX sessions_sync ON sessions(sync_id);
  ALTER TABLE entries ADD COLUMN last_session_at INTEGER;
  CREATE INDEX entries_platform_game ON entries(platform, game_id);
  CREATE INDEX games_title ON games(title COLLATE NOCASE);
  CREATE INDEX games_created ON games(created_at);

  CREATE INDEX sessions_kind_minutes ON sessions(kind, minutes, entry_id);

  -- Minutes of each play session split across local calendar days / hours. game_id,
  -- platform and excluded are copied from entries (kept in sync by triggers) so stats
  -- are served from covering indexes without joins. ends = 1 on the session's last day,
  -- so SUM(ends) counts sessions.
  CREATE TABLE play_days (
    session_id INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    entry_id INTEGER NOT NULL,
    game_id INTEGER NOT NULL,
    platform TEXT NOT NULL,
    excluded INTEGER NOT NULL DEFAULT 0,
    day TEXT NOT NULL,
    minutes REAL NOT NULL,
    ends INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX play_days_range ON play_days(excluded, day, platform, game_id, minutes, ends);
  CREATE INDEX play_days_game ON play_days(game_id, excluded, day, platform, minutes, ends);
  CREATE INDEX play_days_entry ON play_days(entry_id);
  CREATE INDEX play_days_session ON play_days(session_id);
  CREATE TABLE play_hours (
    session_id INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    entry_id INTEGER NOT NULL,
    game_id INTEGER NOT NULL,
    platform TEXT NOT NULL,
    excluded INTEGER NOT NULL DEFAULT 0,
    day TEXT NOT NULL,
    hour INTEGER NOT NULL,
    minutes REAL NOT NULL
  );
  CREATE INDEX play_hours_range ON play_hours(excluded, day, platform, game_id, hour, minutes);
  CREATE INDEX play_hours_entry ON play_hours(entry_id);
  CREATE INDEX play_hours_session ON play_hours(session_id);
  CREATE TRIGGER entries_rollup_sync AFTER UPDATE OF game_id, excluded ON entries
  WHEN OLD.game_id IS NOT NEW.game_id OR OLD.excluded IS NOT NEW.excluded BEGIN
    UPDATE play_days SET game_id = NEW.game_id, excluded = NEW.excluded WHERE entry_id = NEW.id;
    UPDATE play_hours SET game_id = NEW.game_id, excluded = NEW.excluded WHERE entry_id = NEW.id;
  END;

  CREATE TABLE rollup_queue (session_id INTEGER PRIMARY KEY);
  CREATE TABLE rollup_entry_queue (entry_id INTEGER PRIMARY KEY);
  CREATE TRIGGER sessions_rollup_ins AFTER INSERT ON sessions BEGIN
    INSERT OR IGNORE INTO rollup_queue(session_id) VALUES (NEW.id);
  END;
  CREATE TRIGGER sessions_rollup_upd AFTER UPDATE OF kind, minutes, window_start, window_end, started_at, ended_at, entry_id ON sessions BEGIN
    INSERT OR IGNORE INTO rollup_queue(session_id) VALUES (NEW.id);
    INSERT OR IGNORE INTO rollup_entry_queue(entry_id) VALUES (OLD.entry_id);
  END;
  CREATE TRIGGER sessions_rollup_del AFTER DELETE ON sessions BEGIN
    INSERT OR IGNORE INTO rollup_entry_queue(entry_id) VALUES (OLD.entry_id);
  END;
  INSERT INTO rollup_queue(session_id) SELECT id FROM sessions;
  `,
  // 3: error log, history inference, presence tracking, API usage accounting
  `
  CREATE TABLE logs (
    id INTEGER PRIMARY KEY,
    time INTEGER NOT NULL,
    level TEXT NOT NULL,
    source TEXT NOT NULL,
    message TEXT NOT NULL,
    context TEXT,
    stack TEXT
  );
  CREATE INDEX logs_time ON logs(time);
  CREATE INDEX logs_level_time ON logs(level, time);

  -- kind: 'play' (tracked), 'estimate' (inferred pre-tracking history, charted but flagged),
  --       'baseline' (undatable history: lifetime totals only)
  -- confidence: play -> exact | pinned | window ; estimate -> high | medium | low
  ALTER TABLE sessions ADD COLUMN confidence TEXT;
  ALTER TABLE sessions ADD COLUMN device TEXT;

  -- Pre-tracking playtime and everything known about when it happened
  -- (first/last played, achievement unlock times, release date, ...).
  ALTER TABLE entries ADD COLUMN baseline_min INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE entries ADD COLUMN hist TEXT NOT NULL DEFAULT '{}';
  ALTER TABLE entries ADD COLUMN inferred_v INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE entries ADD COLUMN first_played_at INTEGER;
  ALTER TABLE entries ADD COLUMN play_count INTEGER;
  ALTER TABLE entries ADD COLUMN enriched_at INTEGER;
  CREATE INDEX entries_infer ON entries(inferred_v) WHERE baseline_min > 0;

  -- existing installs: fold old "Imported history" baselines into baseline_min so they get inferred
  UPDATE entries SET baseline_min = (SELECT COALESCE(SUM(minutes), 0) FROM sessions s
    WHERE s.entry_id = entries.id AND s.kind = 'baseline' AND s.note IN ('Imported history', 'Playtime before tracking started'));
  DELETE FROM sessions WHERE kind = 'baseline' AND note IN ('Imported history', 'Playtime before tracking started');

  ALTER TABLE play_days ADD COLUMN estimated INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE play_hours ADD COLUMN estimated INTEGER NOT NULL DEFAULT 0;
  DROP INDEX play_days_range;
  DROP INDEX play_days_game;
  DROP INDEX play_hours_range;
  CREATE INDEX play_days_range ON play_days(excluded, estimated, day, platform, game_id, minutes, ends);
  CREATE INDEX play_days_game ON play_days(game_id, excluded, estimated, day, platform, minutes, ends);
  CREATE INDEX play_hours_range ON play_hours(excluded, estimated, day, platform, game_id, hour, minutes);

  -- "currently playing" observations from presence APIs; used to pin sessions to exact times
  CREATE TABLE presence (
    id INTEGER PRIMARY KEY,
    account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    ext_id TEXT NOT NULL,
    title TEXT,
    started_at INTEGER NOT NULL,
    last_seen_at INTEGER NOT NULL,
    ended_at INTEGER
  );
  CREATE INDEX presence_open ON presence(account_id, ended_at);
  CREATE INDEX presence_ext ON presence(account_id, ext_id, started_at);

  -- per account, per hour API call accounting (rate-limit awareness + diagnostics)
  CREATE TABLE api_usage (
    account_id INTEGER NOT NULL,
    hour INTEGER NOT NULL,
    calls INTEGER NOT NULL DEFAULT 0,
    errors INTEGER NOT NULL DEFAULT 0,
    rate_limited INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (account_id, hour)
  );

  ALTER TABLE syncs ADD COLUMN duration_ms INTEGER;
  ALTER TABLE syncs ADD COLUMN details TEXT;
  `,
  // 4: platform history models - product grouping, library removals, session continuity
  `
  ALTER TABLE entries ADD COLUMN group_key TEXT;
  ALTER TABLE entries ADD COLUMN missing_since INTEGER;
  CREATE INDEX entries_group ON entries(group_key) WHERE group_key IS NOT NULL;
  ALTER TABLE presence ADD COLUMN session_id INTEGER;
  ALTER TABLE presence ADD COLUMN device TEXT;
  `,
  // 5: titles normalised again (trademark signs dropped, letters of every script kept), so
  //    existing games are found by the titles that now group with them, and imported copies by
  //    the ext_ids a re-import of the same file now gives them (import:<account>:<title>)
  (db) => renormalizeTitles(db),
  // 6: achievements / trophies of each entry, as the platform lists them (name, icon, rarity,
  //    gamerscore or trophy grade) with the player's unlock times. Kept apart from playtime: they
  //    never change sessions or totals, and the session an unlock belongs to is found by time when
  //    read (sessions are edited, split and merged, so no session id is stored here). Safe to run
  //    again on a database that has it.
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS achievements (
        id INTEGER PRIMARY KEY,
        entry_id INTEGER NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
        ach_id TEXT NOT NULL,          -- Steam apiname | Xbox achievement id | PSN '<npCommunicationId>:<trophyId>'
        name TEXT,
        description TEXT,
        icon_url TEXT,
        icon_locked_url TEXT,
        unlocked INTEGER NOT NULL DEFAULT 0,
        unlocked_at INTEGER,           -- NULL when locked, or unlocked at a time the platform doesn't know
        rarity REAL,                   -- % of the platform's players who have it
        points INTEGER,                -- Xbox gamerscore
        grade TEXT,                    -- PSN bronze | silver | gold | platinum
        hidden INTEGER,                -- secret until unlocked (NULL = not said)
        group_id TEXT,                 -- PSN trophy group ('default', DLC groups '001', ...)
        sort INTEGER,                  -- the platform's order
        first_seen_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS achievements_entry_ach ON achievements(entry_id, ach_id);
      CREATE INDEX IF NOT EXISTS achievements_entry_time ON achievements(entry_id, unlocked_at);
      CREATE INDEX IF NOT EXISTS achievements_time ON achievements(unlocked_at) WHERE unlocked_at IS NOT NULL;
    `);
    // the achievement data version an entry was last read with (0 = never: read once by the
    // back-fill, like inferred_v) and when it was read (titles played since are read again)
    const cols = new Set(db.prepare('PRAGMA table_info(entries)').all().map((c) => c.name));
    if (!cols.has('ach_v')) db.exec('ALTER TABLE entries ADD COLUMN ach_v INTEGER NOT NULL DEFAULT 0');
    if (!cols.has('ach_at')) db.exec('ALTER TABLE entries ADD COLUMN ach_at INTEGER');
  },
  // 7: "What should I play?" feedback: a game snoozed until a time, or never suggested again.
  //    Safe to run again on a database that has it.
  `
  CREATE TABLE IF NOT EXISTS suggest_feedback (
    game_id INTEGER PRIMARY KEY REFERENCES games(id) ON DELETE CASCADE,
    action TEXT NOT NULL,          -- 'snooze' | 'never'
    until INTEGER,                 -- snooze: suggested again from this time
    created_at INTEGER NOT NULL
  );
  `,
  // 8: achievements known from an import (GameTrack) until the platform reports them, and how
  //    many achievements the platform says a title has (Xbox lists are read page by page: a
  //    partly read title must not look complete)
  (db) => {
    const cols = (t) => new Set(db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name));
    if (!cols('achievements').has('source')) db.exec('ALTER TABLE achievements ADD COLUMN source TEXT'); // 'gametrack' | NULL = the platform
    if (!cols('entries').has('ach_total')) db.exec('ALTER TABLE entries ADD COLUMN ach_total INTEGER');
  },
  // 9: game metadata from IGDB (optional): the match and its details per game, and its tags
  //    (genres, themes, modes, perspectives, franchises, developers, publishers) for grouping.
  //    Safe to run again on a database that has them.
  `
  CREATE TABLE IF NOT EXISTS game_meta (
    game_id INTEGER PRIMARY KEY REFERENCES games(id) ON DELETE CASCADE,
    igdb_id INTEGER,               -- NULL: looked up, nothing matched
    matched_by TEXT NOT NULL,      -- 'steam' (the Steam app id) | 'title' | 'manual' | 'none'
    locked INTEGER NOT NULL DEFAULT 0, -- chosen by hand: never matched again on its own
    name TEXT, slug TEXT, url TEXT, summary TEXT,
    release_date INTEGER,          -- first release, epoch ms
    rating REAL, rating_count INTEGER,
    ttb_main INTEGER, ttb_extra INTEGER, ttb_complete INTEGER, -- typical minutes to beat
    cover_image TEXT,
    tries INTEGER NOT NULL DEFAULT 0,
    fetched_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS game_meta_igdb ON game_meta(igdb_id);
  CREATE TABLE IF NOT EXISTS game_tags (
    game_id INTEGER NOT NULL REFERENCES games(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,            -- genre | theme | mode | perspective | franchise | developer | publisher
    name TEXT NOT NULL,
    PRIMARY KEY (game_id, kind, name)
  ) WITHOUT ROWID;
  CREATE INDEX IF NOT EXISTS game_tags_kind ON game_tags(kind, name, game_id);
  `,
  // 10: what a stretch of history rests on, so charts can tell it apart. sessions.basis (estimates):
  //     'confirmed' (you confirmed it or set its dates) | 'anchored' (an achievement unlock falls in it) | NULL.
  //     play_days.basis: 0 tracked live, 1 imported session, 2 unlock-anchored estimate,
  //     3 confirmed estimate, 4 other estimate (estimated stays 0/1 as before). Safe to run again.
  //     Worked out in SQL by the rules inferHistory applies (v6), so history dated by v5 needs no
  //     re-dating on the first start: the upgrade takes a fraction of a second, not seconds.
  (db) => {
    const cols = (t) => new Set(db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name));
    if (!cols('sessions').has('basis')) {
      db.exec('ALTER TABLE sessions ADD COLUMN basis TEXT');
      // a confirmed estimate kept as it was (manual.chunks) is confirmed throughout; dates you set
      // confirm its history part; otherwise an achievement unlock inside the stretch anchors it
      db.exec(`UPDATE sessions SET basis = (
          SELECT CASE
            WHEN json_extract(e.hist, '$.manual.chunks') IS NOT NULL AND json_extract(e.hist, '$.mode') IS NOT 'undated' THEN 'confirmed'
            WHEN (json_extract(e.hist, '$.manual.start') IS NOT NULL OR json_extract(e.hist, '$.manual.end') IS NOT NULL) AND sessions.note IS NOT 'Recent play before tracking' THEN 'confirmed'
            WHEN EXISTS (SELECT 1 FROM json_each(e.hist, '$.anchors') x WHERE x.value >= sessions.window_start AND x.value <= sessions.window_end) THEN 'anchored'
          END FROM entries e WHERE e.id = sessions.entry_id)
        WHERE source = 'inferred' AND kind = 'estimate'`);
      // history dated by v5 is now what v6 would date (the basis was the only change)
      db.exec('UPDATE entries SET inferred_v = 6 WHERE inferred_v = 5 AND baseline_min > 0');
    }
    if (!cols('play_days').has('basis')) {
      // ALTER ... DEFAULT 0 already reads 0 (tracked): only the other rows are written, before the
      // indexes below are rebuilt (so they are never maintained row by row)
      db.exec('ALTER TABLE play_days ADD COLUMN basis INTEGER NOT NULL DEFAULT 0');
      db.exec(`UPDATE play_days SET basis = 4 WHERE estimated = 1;
        UPDATE play_days SET basis = 3 WHERE estimated = 1 AND session_id IN (SELECT id FROM sessions WHERE basis = 'confirmed');
        UPDATE play_days SET basis = 2 WHERE estimated = 1 AND session_id IN (SELECT id FROM sessions WHERE basis = 'anchored');
        UPDATE play_days SET basis = 1 WHERE estimated = 0 AND session_id IN (SELECT id FROM sessions WHERE source = 'import');`);
    }
    // the covering indexes carry basis too, so stats by basis stay index-only; in the range index
    // it follows platform, so GROUP BY day, platform, estimated, basis streams off the index
    const idx = (n) => db.prepare("SELECT sql FROM sqlite_master WHERE type = 'index' AND name = ?").get(n)?.sql || '';
    if (!/platform, basis/.test(idx('play_days_range'))) db.exec('DROP INDEX IF EXISTS play_days_range; CREATE INDEX play_days_range ON play_days(excluded, estimated, day, platform, basis, game_id, minutes, ends);');
    if (!/basis/.test(idx('play_days_game'))) db.exec('DROP INDEX IF EXISTS play_days_game; CREATE INDEX play_days_game ON play_days(game_id, excluded, estimated, day, platform, minutes, ends, basis);');
  },
  // 11: placeholder times are no dates: Steam reports 1 Jan 1970 + a day as the last played time of
  //     games last played before it kept the date (shown as "played 56 years ago", history dated 1970)
  `
  UPDATE entries SET last_played_at = NULL WHERE last_played_at < 31536000000;
  UPDATE entries SET first_played_at = NULL WHERE first_played_at < 31536000000;
  UPDATE entries SET hist = json_remove(hist, '$.last_played_at') WHERE json_extract(hist, '$.last_played_at') < 31536000000;
  UPDATE entries SET hist = json_remove(hist, '$.first_played_at') WHERE json_extract(hist, '$.first_played_at') < 31536000000;
  `,
  // 12: a rarity of 0 is "not known" (a GameTrack import wrote it for thousands of Xbox 360
  //     achievements): stored as 0% they made every unlock of theirs the rarest. And a game with
  //     time played is no wish: the same import took GameTrack's stale "Wanted" for games bought
  //     and played since
  `
  UPDATE achievements SET rarity = NULL WHERE rarity = 0;
  UPDATE games SET status = 'unset' WHERE status = 'wishlist'
    AND id IN (SELECT game_id FROM entries WHERE excluded = 0 GROUP BY game_id HAVING SUM(playtime_min) > 0);
  `,
  // 13: a GameTrack import took its "Wanted" for games one of your accounts already holds (owned on
  //     Steam, played on Xbox): only the wishes that import itself set are taken back (they carry
  //     its timestamp), never one you set here
  `
  UPDATE games SET status = 'unset' WHERE status = 'wishlist'
    AND id IN (SELECT game_id FROM entries WHERE account_id IS NOT NULL)
    AND updated_at IN (SELECT first_seen_at FROM entries WHERE account_id IS NULL AND ext_id LIKE 'import:gametrack:%');
  `,
  // 14: IGDB's times to beat that cannot be right are dropped (igdb.js saneTimes: the same rules, in the
  //     same order): a main story over 200 hours or 1.5 times the "with extras" time, then a completion
  //     time over ten times the longer of the two that are left (over 1,000 hours with neither)
  `
  UPDATE game_meta SET ttb_main = NULL WHERE ttb_main > 12000 OR (ttb_extra > 0 AND ttb_main > ttb_extra * 1.5);
  UPDATE game_meta SET ttb_complete = NULL WHERE ttb_complete > 0 AND CASE WHEN MAX(COALESCE(ttb_main, 0), COALESCE(ttb_extra, 0)) > 0
    THEN ttb_complete > MAX(COALESCE(ttb_main, 0), COALESCE(ttb_extra, 0)) * 10 ELSE ttb_complete > 60000 END;
  `,
  // 15: an import wrote 0 for "no last-played date" on entries it updated: read as played (in 1970), an
  //     untouched game counted among the games played
  `
  UPDATE entries SET last_played_at = NULL WHERE last_played_at IS NOT NULL AND last_played_at <= 0;
  `,
  // 16: API tokens get a scope: full (everything, as before) or read (stats only: a TV, a dashboard)
  //     (a function: a database whose version was set back to replay migrations may have it already)
  (db) => {
    if (!db.prepare('PRAGMA table_info(api_tokens)').all().some((c) => c.name === 'scope')) db.exec("ALTER TABLE api_tokens ADD COLUMN scope TEXT NOT NULL DEFAULT 'full'");
  },
  // 17: what was last sent to Yamtrack per game (services/yamtrack.js), so a send carries only the
  //     games that changed since, and a salt of this library's own for the ids of games IGDB has not
  //     matched (two Vestigo servers never share one in a Yamtrack). Nothing that is here changes.
  `
  CREATE TABLE IF NOT EXISTS yamtrack_sent (
    game_id INTEGER PRIMARY KEY REFERENCES games(id) ON DELETE CASCADE,
    sig TEXT NOT NULL,
    sent_at INTEGER NOT NULL
  );
  INSERT OR IGNORE INTO settings(key, value) VALUES ('yamtrack_salt', '"' || lower(hex(randomblob(6))) || '"');
  `,
  // 18: a wide picture per game from IGDB (its first artwork, else a screenshot) for the Apple TV's
  //     backdrops. NULL = not asked yet ('' = IGDB has none): matched games are read again once to fill it.
  (db) => {
    if (!db.prepare('PRAGMA table_info(game_meta)').all().some((c) => c.name === 'art_image')) db.exec('ALTER TABLE game_meta ADD COLUMN art_image TEXT');
  },
  // 19: the fixes you make (merge, split, count or not, delete, edit a session, set dates, ...),
  //     each with the rows it changed, so any of them can be undone later (services/changes.js).
  //     A new table: nothing that is here changes.
  `
  CREATE TABLE IF NOT EXISTS changes (
    id INTEGER PRIMARY KEY,
    at INTEGER NOT NULL,
    kind TEXT NOT NULL,
    label TEXT NOT NULL,
    game_ids TEXT NOT NULL,        -- JSON: the games it touched
    effect TEXT,                   -- JSON: hours before / after (changes.js effectOf)
    data TEXT NOT NULL,            -- JSON: per table, the rows before and after (only what differs)
    undone_at INTEGER,
    reverts INTEGER                -- an undo: the fix it took back
  );
  `,
  // 20: titles normalised again: words that name a remaster or remake (Definitive, Anniversary,
  //     Legendary) and an "X" are kept, so new copies of a remaster find the remaster, never the
  //     original. Games already holding both stay as they are: the duplicates page lists them as
  //     "Different games?" for you to split (nothing is split for you).
  (db) => renormalizeTitles(db),
  // 21: hours you typed as played before (a game added by hand) become a playthrough of their own:
  //     a copy with your dates and where you played, apart from the sessions you log by hand, so a
  //     second time you played it never re-dates the first and a logged session never joins them
  (db) => splitTypedHistory(db),
  // 22: IGDB's "with extras" times that cannot be right are dropped too (igdb.js saneTimes): over 400
  //     hours, or over ten times the main story (one game was given 8,165 hours)
  `
  UPDATE game_meta SET ttb_extra = NULL WHERE ttb_extra > 24000 OR (ttb_main > 0 AND ttb_extra > ttb_main * 10);
  `,
  // 23: when you started, beat, completed (100%) and dropped a game (services/statusdates.js): a
  //     local day, month or year. Year in review counted "completed" by the day a game's record was
  //     last edited; it counts these. Nothing that is here changes: no date is guessed for a game
  //     already finished (its page asks, and an import that knows the dates fills them)
  (db) => {
    const have = new Set(db.prepare('PRAGMA table_info(games)').all().map((c) => c.name));
    for (const col of ['started_on', 'beaten_on', 'completed_on', 'dropped_on']) if (!have.has(col)) db.exec(`ALTER TABLE games ADD COLUMN ${col} TEXT`);
  },
  // 24: a console typed several ways in a file ("Xbox 360", "X360", "xbox360") was stored as several
  //     platforms, so Legends and Lifetime split one console (audit ENGINE-4). Imported copies take the
  //     one key the importer now gives them. A copy whose key is already taken by the same game's other
  //     spelling is left as it is (merging two copies is a fix you choose, never one made for you)
  (db) => {
    const rows = db.prepare("SELECT id, platform, ext_id FROM entries WHERE account_id IS NULL AND ext_id LIKE 'import:%'").all();
    const taken = db.prepare('SELECT 1 FROM entries WHERE account_id IS NULL AND platform = ? AND ext_id = ?');
    const set = db.prepare('UPDATE entries SET platform = ? WHERE id = ?');
    for (const e of rows) {
      const key = canonicalPlatform(e.platform);
      if (!key || key === e.platform || taken.get(key, e.ext_id)) continue;
      set.run(key, e.id);
      // the day and hour rollups carry the platform too
      for (const t of ['play_days', 'play_hours']) db.prepare(`UPDATE ${t} SET platform = ? WHERE entry_id = ?`).run(key, e.id);
    }
  },
  // 25: correcting the platform of a playthrough also changes its chart buckets.
  `
  CREATE TRIGGER IF NOT EXISTS entries_platform_sync AFTER UPDATE OF platform ON entries
  WHEN OLD.platform IS NOT NEW.platform BEGIN
    UPDATE play_days SET platform = NEW.platform WHERE entry_id = NEW.id;
    UPDATE play_hours SET platform = NEW.platform WHERE entry_id = NEW.id;
  END;
  UPDATE play_days SET platform = e.platform FROM entries AS e
    WHERE entry_id = e.id AND play_days.platform != e.platform;
  UPDATE play_hours SET platform = e.platform FROM entries AS e
    WHERE entry_id = e.id AND play_hours.platform != e.platform;
  `,
  // 26: what each service Vestigo reports to was last sent (services/reporting.js), so a send carries
  //     only what changed. A new table: nothing that is here changes.
  `
  CREATE TABLE IF NOT EXISTS reports_sent (
    target TEXT NOT NULL,
    key TEXT NOT NULL,
    sig TEXT NOT NULL,
    sent_at INTEGER NOT NULL,
    PRIMARY KEY (target, key)
  ) WITHOUT ROWID;
  `,
  // 27: when you rated a game by hand, and the forecast first shown for a game you had not played
  //     (services/suggest.js). Together they say, later, how close the forecasts came, on ratings the
  //     forecast cannot have seen. Neither is a rating, and neither is exported. Safe to run again.
  `
  CREATE TABLE IF NOT EXISTS rating_dates (
    game_id INTEGER PRIMARY KEY REFERENCES games(id) ON DELETE CASCADE,
    rated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS game_forecasts (
    game_id INTEGER PRIMARY KEY REFERENCES games(id) ON DELETE CASCADE,
    value REAL NOT NULL,           -- 0..10, as first shown
    usual REAL NOT NULL,           -- your usual rating that day: what a forecast has to beat
    shown_at INTEGER NOT NULL
  );
  `,
  // 28: how you have a game (bought, through a subscription, borrowed, on a disc) and, where it
  //     helps, from what or whom ("Game Pass", "my brother"). Nothing is guessed for the games that
  //     are here: a game says nothing until you do. Safe to run again.
  (db) => {
    const cols = new Set(db.prepare('PRAGMA table_info(games)').all().map((c) => c.name));
    for (const col of ['have', 'have_via']) if (!cols.has(col)) db.exec(`ALTER TABLE games ADD COLUMN ${col} TEXT`);
  },
  // 29: what you paid for a game, in hundredths of your currency (services/cost.js). Nothing is
  //     filled in: a game has no price until you type one. Safe to run again.
  (db) => {
    if (!db.prepare('PRAGMA table_info(games)').all().some((c) => c.name === 'paid')) db.exec('ALTER TABLE games ADD COLUMN paid INTEGER');
  },
];

/** Each by-hand copy holding hours from before it was added: those hours move to a playthrough copy, dates and all. */
function splitTypedHistory(db) {
  const rows = db.prepare("SELECT * FROM entries WHERE account_id IS NULL AND platform = 'manual' AND baseline_min > 0").all();
  const ins = db.prepare(`INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, baseline_min, first_played_at, last_played_at, first_seen_at, last_synced_at, excluded, meta, hist, inferred_v)
    VALUES (NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const taken = db.prepare('SELECT 1 FROM entries WHERE platform = ? AND ext_id = ?');
  for (const e of rows) {
    const meta = JSON.parse(e.meta || '{}'); const h = JSON.parse(e.hist || '{}');
    const on = playedOn(meta.played_on);
    let ext = `playthrough:${e.game_id}:${e.first_seen_at}`;
    for (let i = 2; taken.get(on.platform, ext); i++) ext = `playthrough:${e.game_id}:${e.first_seen_at}:${i}`;
    const { joined, ...ph } = h; void joined;
    ph.tracking_start ??= e.first_seen_at;
    const m = ph.manual || {};
    const id = Number(ins.run(e.game_id, on.platform, ext, e.title, e.baseline_min, e.baseline_min, m.start || null, m.end || m.start || null, e.first_seen_at, e.last_synced_at, e.excluded,
      JSON.stringify({ kind: 'playthrough', played_on: on.label }), JSON.stringify(ph), e.inferred_v ?? 0).lastInsertRowid);
    // the dated hours go with them (the same sessions: nothing is re-dated)
    db.prepare("UPDATE sessions SET entry_id = ? WHERE entry_id = ? AND source = 'inferred'").run(id, e.id);
    // the by-hand copy keeps what you logged; with nothing logged it is no longer needed
    const keep = { ...(h.joined ? { joined: h.joined } : {}) };
    db.prepare('UPDATE entries SET playtime_min = playtime_min - ?, baseline_min = 0, hist = ?, inferred_v = 0 WHERE id = ?').run(e.baseline_min, JSON.stringify(keep), e.id);
    const left = db.prepare('SELECT playtime_min m, (SELECT COUNT(*) FROM sessions WHERE entry_id = ?) n FROM entries WHERE id = ?').get(e.id, e.id);
    if (left.m <= 0 && left.n === 0) db.prepare('DELETE FROM entries WHERE id = ?').run(e.id);
  }
}

/** Stored titles normalised by the current rules (games' norm_title, imported copies' ext_id). */
function renormalizeTitles(db) {
  const upd = db.prepare('UPDATE games SET norm_title = ? WHERE id = ?');
  for (const g of db.prepare('SELECT id, title, norm_title FROM games').all()) {
    const norm = normalizeTitle(g.title);
    if (norm !== g.norm_title) upd.run(norm, g.id);
  }
  const taken = db.prepare('SELECT 1 FROM entries WHERE account_id IS NULL AND platform = ? AND ext_id = ?');
  const updExt = db.prepare('UPDATE entries SET ext_id = ? WHERE id = ?');
  for (const e of db.prepare("SELECT id, platform, ext_id, title FROM entries WHERE account_id IS NULL AND ext_id LIKE 'import:%' ORDER BY id").all()) {
    const acc = importedAccount(e.ext_id, e.title);
    const ext = `import:${acc ? `${acc}:` : ''}${normalizeTitle(e.title)}`;
    // two copies that now spell the same: the first keeps the key, the other its old one
    if (ext !== e.ext_id && !taken.get(e.platform, ext)) updExt.run(ext, e.id);
  }
}

/** The schema version this build migrates a database to. */
export const SCHEMA_VERSION = MIGRATIONS.length;

/** version(): of the program opening it, for Settings' Weekly check (services/filecheck.js). Without one the file is always checked. */
export function openDb(file, { version = null } = {}) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  // Check existing libraries before changing the journal or running migrations.
  const known = file !== ':memory:' && version ? lastCheck(file, version) : null;
  if (known != null) checked(db, known);
  else if (file !== ':memory:') {
    try {
      db.exec('PRAGMA busy_timeout = 5000');
      if (db.prepare('PRAGMA quick_check(1)').get()?.quick_check !== 'ok') {
        throw new Error('Library integrity check failed. Keep the original file and compare a verified backup before restoring.');
      }
      checked(db, Date.now());
    } catch (error) {
      db.close();
      throw error;
    }
  }
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA synchronous = NORMAL;');
  // an 8 MB page cache (SQLite's default is 2 MB: stats over a large library re-read the same pages
  // from the OS on every query), and a WAL that shrinks back to 32 MB once checkpointed instead of
  // keeping the size a big import or index rebuild once grew it to (3 MB where memory is short: the
  // system's own cache still holds the pages, and gives way when something needs the room)
  db.exec(`PRAGMA cache_size = ${SMALL ? -3072 : -8192}; PRAGMA journal_size_limit = 33554432;`);
  migrate(db);
  readingsBySync(db);
  rememberSeparatePlays(db);
  titleRules(db);
  platformNames(db);
  impossibleValues(db);
  db.exec(ACH_PROGRESS_TABLE); // (no numbered step: an older version opens the library as before)
  plannerStats(db);
  reviewTables(db);
  // One unfinished visit per private library. The revision survives restarts
  // and also changes when the draft is cleared, invalidating old tabs.
  db.exec(`CREATE TABLE IF NOT EXISTS remember_draft (
    id INTEGER PRIMARY KEY CHECK (id=1), revision TEXT NOT NULL, previous TEXT,
    saved_at INTEGER, picks INTEGER DEFAULT 0, maybes INTEGER DEFAULT 0,
    data TEXT, releases TEXT
  );
  INSERT OR IGNORE INTO remember_draft(id,revision) VALUES(1,lower(hex(randomblob(16))));`);
  db.exec(GAME_STATS_TABLE); // (no numbered step: an older version opens the library as before)
  trackPlay(db);
  trackHoldings(db);
  return db;
}

/** What a game itself counted about you (services/gamestats.js). A row is one account's counts of one title; it goes with the account. */
const GAME_STATS_TABLE = `
  CREATE TABLE IF NOT EXISTS game_stats (
    account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    ext_id TEXT NOT NULL,
    stats TEXT NOT NULL DEFAULT '[]',  -- [{ label, value, format }], as the game orders them
    read_at INTEGER,                   -- when they were last read (null: never)
    tried_at INTEGER NOT NULL,
    PRIMARY KEY (account_id, ext_id)
  ) WITHOUT ROWID;
`;


/**
 * What Steam's players say of a game (services/steamreviews.js): by Steam page, and which pages an IGDB game
 * has. Nothing in them is yours or points at a game of yours, so they are no numbered step: an older version
 * opens the library as before, and a restored one asks Steam again.
 */
const reviewTables = (db) => db.exec(`
  CREATE TABLE IF NOT EXISTS steam_reviews (
    appid INTEGER PRIMARY KEY, positive INTEGER NOT NULL DEFAULT 0, total INTEGER NOT NULL DEFAULT 0, score REAL, label TEXT,
    recent_positive INTEGER, recent_total INTEGER, tries INTEGER NOT NULL DEFAULT 0, fetched_at INTEGER, next_at INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS steam_tags (appid INTEGER PRIMARY KEY, tags TEXT NOT NULL DEFAULT '[]', next_at INTEGER NOT NULL DEFAULT 0);
  CREATE TABLE IF NOT EXISTS steam_pages (igdb_id INTEGER PRIMARY KEY, appids TEXT NOT NULL DEFAULT '[]', next_at INTEGER NOT NULL DEFAULT 0);`);

/** How far along a locked achievement is, where the platform says (Xbox: 37 of 50). Gone once it unlocks. */
const ACH_PROGRESS_TABLE = `
  CREATE TABLE IF NOT EXISTS achievement_progress (
    entry_id INTEGER NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
    ach_id TEXT NOT NULL,
    current INTEGER NOT NULL,
    target INTEGER NOT NULL,
    PRIMARY KEY (entry_id, ach_id)
  );
`;

/**
 * What the library-wide answers (series, Legends, milestones, findings, stats, records) read besides play and unlocks:
 * token -> its table and the columns that change it. A column not named here can change without any of
 * those answers being worked out again (a game's note, a rating, when a sync last looked), so an answer that
 * comes to read another one needs it here first: test/suite/kept-library.test.js checks what each reads.
 */
export const LIBRARY_READS = {
  titles: { table: 'games', columns: ['id', 'title', 'norm_title'] },
  shelf: { table: 'games', columns: ['cover_url', 'hidden', 'created_at'] },
  marks: { table: 'games', columns: ['status', 'started_on', 'beaten_on', 'completed_on', 'dropped_on'] },
  owned: { table: 'entries', columns: ['id', 'account_id', 'game_id', 'platform', 'ext_id', 'title', 'playtime_min', 'last_played_at', 'first_played_at', 'last_session_at', 'first_seen_at', 'baseline_min', 'ach_total', 'ach_v', 'excluded', 'meta', 'hist'] },
  facts: { table: 'game_meta', columns: ['game_id', 'igdb_id', 'name', 'release_date', 'ttb_main', 'ttb_extra', 'ttb_complete', 'cover_image'] },
  tags: { table: 'game_tags', columns: ['game_id', 'kind', 'name'] },
  sittings: { table: 'sessions', columns: ['id', 'entry_id', 'sync_id', 'source', 'kind', 'minutes', 'window_start', 'window_end', 'started_at', 'ended_at', 'note', 'created_at', 'confidence', 'device', 'basis'] },
  lists: { table: 'achievements', columns: ['id', 'ach_id', 'name', 'description', 'icon_url', 'icon_locked_url', 'hidden', 'group_id'] },
};

/**
 * Tokens for the state of what the slow answers read most: the play itself (the days of play, and the
 * sessions' own times), the unlocks, and the copies (which game each is of, on what platform, whether it
 * counts). What is worked out from one of them then outlives a save that touches only the others: a
 * status, a note or a cover drops none, a sitting leaves the unlocks (stats.js playMemo, unlockMemo).
 * Kept by triggers, so no write can miss it, and in this connection's temporary tables: nothing is added
 * to the file, and a change rolled back takes its token back with it. Random, not a count: after a roll
 * back, a count would come by the same number again. A sync that writes a list as it was changes none.
 * `past` is the play of before `since`, the first of a month a while ago: a sync brings play of the last
 * days, so what the years before add up to stands, and only the days since are added again.
 * `days` and `pastdays` are the same for each copy's own days, whatever game it is of and whether it counts:
 * hiding, merging or moving a copy changes `play` and `past`, and leaves these. `counted`, `pastcounted` and
 * `counting` (for the copies) are the same for what counts, whatever game it is of: merging or moving leaves them.
 * The rest of what the library-wide answers read has its tokens too (LIBRARY_READS, stats.js libraryMemo and,
 * for what your marks on games have no part in, unmarkedMemo).
 */
function trackPlay(db) {
  const month = new Date(); month.setHours(12, 0, 0, 0); month.setDate(1); month.setMonth(month.getMonth() - 2);
  const since = `${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, '0')}-01`;
  // (a sitting that may reach back past it, whatever the time zone)
  const early = (row) => `COALESCE(${row}.window_start, ${row}.started_at, 0) < ${month.getTime() + 2 * 86_400_000}`;
  const sat = `${early('OLD')} OR ${early('NEW')}`;
  // (and one that ended before it, or may have: stats.js sittingParts tells them apart by sort_time)
  const ended = (row) => `WHEN ${row}.sort_time < ${month.getTime() + 2 * 86_400_000}`;
  const unlock = ['entry_id', 'unlocked', 'unlocked_at', 'rarity', 'points', 'grade'];
  const copy = ['game_id', 'platform', 'excluded'];
  // Import previews also depend on which copy and account a title will
  // join. Changes to covers, achievement counts or poll times do not count.
  const targets = ['id', 'account_id', 'ext_id', 'title', 'first_seen_at', 'playtime_min'];
  const owners = ['id', 'platform', 'name', 'created_at'];
  const times = 'entry_id, source, kind, basis, confidence, minutes, window_start, window_end, started_at, ended_at';
  const others = Object.keys(LIBRARY_READS);
  const tokens = [...DAY_TOKENS, 'counting', 'unlocks', 'copies', 'import_keys', ...others];
  // A row that comes or goes changes every token of its table: one trigger for them all, since a sync, an
  // import and a restore write rows by the thousand.
  const rows = { entries: ['counting', 'copies'], achievements: ['unlocks'], accounts: ['import_keys'] };
  for (const k of others) (rows[LIBRARY_READS[k].table] ||= []).push(k);
  db.exec(`CREATE TEMP TABLE play_state(since TEXT NOT NULL, ${tokens.map((k) => `${k} TEXT NOT NULL`).join(', ')});
    INSERT INTO temp.play_state VALUES ('${since}', ${tokens.map(() => TOKEN).join(', ')});
    ${dayTriggers(since)}
    CREATE TEMP TRIGGER play_state_session AFTER UPDATE OF ${times} ON main.sessions ${renew(['play', 'counted'], ['past', 'pastcounted'], sat)};
    CREATE TEMP TRIGGER play_state_early_session_new AFTER INSERT ON main.sessions ${ended('NEW')} ${renew(['pastcounted'])};
    CREATE TEMP TRIGGER play_state_early_session_gone AFTER DELETE ON main.sessions ${ended('OLD')} ${renew(['pastcounted'])};
    -- A morning trophy needs an exact start, even if the times themselves did not move.
    CREATE TEMP TRIGGER play_state_precision AFTER UPDATE OF confidence ON main.sessions ${differs(['confidence'])} ${renew(['counted'], ['pastcounted'], sat)};
    CREATE TEMP TRIGGER play_state_count_copied AFTER UPDATE OF platform, excluded ON main.entries ${differs(['platform', 'excluded'])} ${renew(['counting'])};
    CREATE TEMP TRIGGER play_state_unlocked AFTER UPDATE OF ${unlock.join(', ')} ON main.achievements ${differs(unlock)} ${renew(['unlocks'])};
    CREATE TEMP TRIGGER play_state_copied AFTER UPDATE OF ${copy.join(', ')} ON main.entries ${differs(copy)} ${renew(['copies'])};
    CREATE TEMP TRIGGER import_entry_changed AFTER UPDATE OF ${targets.join(', ')} ON main.entries ${differs(targets)} ${renew(['import_keys'])};
    CREATE TEMP TRIGGER import_console_changed AFTER UPDATE OF meta ON main.entries
      WHEN OLD.account_id IS NULL AND OLD.meta IS NOT NEW.meta ${renew(['import_keys'])};
    CREATE TEMP TRIGGER import_owner_changed AFTER UPDATE OF ${owners.join(', ')} ON main.accounts ${differs(owners)} ${renew(['import_keys'])};
    ${Object.entries(rows).map(([table, all]) => `CREATE TEMP TRIGGER play_state_${table}_new AFTER INSERT ON main.${table} ${renew(all)};
    CREATE TEMP TRIGGER play_state_${table}_gone AFTER DELETE ON main.${table} ${renew(all)};`).join('\n')}
    ${others.map((k) => {
    const { table, columns } = LIBRARY_READS[k];
    return `CREATE TEMP TRIGGER play_state_${k}_set AFTER UPDATE OF ${columns.join(', ')} ON main.${table} ${differs(columns)} ${renew([k])};`;
  }).join('\n')}`);
}

const TOKEN = 'hex(randomblob(8))';
const DAY_TOKENS = ['play', 'past', 'days', 'pastdays', 'counted', 'pastcounted'];
const differs = (cols) => `WHEN ${cols.map((c) => `OLD.${c} IS NOT NEW.${c}`).join(' OR ')}`;
/**
 * A trigger's body: new tokens for `now`, and for `before` when the row is one of the past.
 * @param {string[]} now @param {string[]} [before] @param {string} [past]
 */
const renew = (now, before = [], past = '') => `BEGIN UPDATE play_state SET ${now.map((k) => `${k} = ${TOKEN}`).join(', ')};${
  before.length ? ` UPDATE play_state SET ${before.map((k) => `${k} = ${TOKEN}`).join(', ')} WHERE ${past};` : ''} END`;

/** The triggers on the days of play (trackPlay), by name: what untracked() puts away and back. */
function dayTriggers(since) {
  const count = ['session_id', 'entry_id', 'platform', 'excluded', 'day', 'minutes', 'ends', 'estimated', 'basis'];
  const all = ['play', 'days', 'counted']; const before = ['past', 'pastdays', 'pastcounted'];
  const either = `OLD.day < '${since}' OR NEW.day < '${since}'`;
  return `CREATE TEMP TRIGGER play_state_day_insert AFTER INSERT ON main.play_days ${renew(all, before, `NEW.day < '${since}'`)};
    CREATE TEMP TRIGGER play_state_day_delete AFTER DELETE ON main.play_days ${renew(all, before, `OLD.day < '${since}'`)};
    CREATE TEMP TRIGGER play_state_update AFTER UPDATE ON main.play_days ${renew(['play'], ['past'], either)};
    CREATE TEMP TRIGGER play_state_day_update AFTER UPDATE OF entry_id, day, minutes, estimated ON main.play_days ${renew(['days'], ['pastdays'], either)};
    CREATE TEMP TRIGGER play_state_count_update AFTER UPDATE OF ${count.join(', ')} ON main.play_days ${differs(count)} ${renew(['counted'], ['pastcounted'], either)};`;
}

/**
 * Write a great many days of play (rollup.js: a rebuild, a first sync) with the triggers on them put away:
 * they would run once a row, so the tokens are renewed once instead, before the write, those of the past too. Inside the caller's
 * transaction: a rollback puts the triggers and the tokens back with the days.
 */
export function untracked(db, write) {
  let since = null;
  try { since = db.prepare('SELECT since FROM temp.play_state').get()?.since; } catch { /* a database opened without trackPlay */ }
  if (!since || !inTx(db)) return write();
  for (const name of dayTriggers(since).match(/play_state_\w+(?= AFTER)/g)) db.exec(`DROP TRIGGER temp.${name}`);
  db.exec(`UPDATE temp.play_state SET ${DAY_TOKENS.map((k) => `${k} = ${TOKEN}`).join(', ')}`);
  const out = write();
  db.exec(dayTriggers(since));
  return out;
}

/**
 * Stored title keys follow the title rules of this build (services/titles.js TITLE_RULES): a library
 * keyed under other rules (or under rules a version changed without saying so) is keyed again, once.
 * Schema migrations used to do this, one per change of the rules; now a change of the number does.
 */
export function titleRules(db) {
  try {
    const row = db.prepare("SELECT value FROM settings WHERE key = 'title_rules'").get();
    if (row && Number(row.value) === TITLE_RULES) return false;
    db.exec('BEGIN IMMEDIATE');
    try {
      renormalizeTitles(db);
      db.prepare("INSERT INTO settings(key, value) VALUES ('title_rules', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(String(TITLE_RULES));
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
    return true;
  } catch {
    return false; // a read-only copy (the Apple TV's): keyed by the device that writes it
  }
}

/**
 * The readings of each sync, found by the sync. Unlinking an account deletes its syncs, and SQLite then looks
 * for the readings of every one: without this it read them all each time (17,500 syncs and 40,000 readings:
 * 14 seconds with nothing else answered). An index alone changes no answer and no older version minds it, so
 * it is no schema version of its own, which would keep a library from being opened by the version before.
 */
function readingsBySync(db) {
  try { db.exec('CREATE INDEX IF NOT EXISTS snapshots_sync ON snapshots(sync_id)'); } catch { /* a read-only copy, or a full disk: slower, never wrong */ }
}

/** Copies stored under another name of a console take its own (services/platforms.js), once per change of the names. */
function platformNames(db) {
  try { return tx(db, () => repairPlatforms(db)); } catch { return 0; } // (a read-only copy: the device that writes it does)
}

/**
 * Once per library: values earlier versions took from a file and nothing can use. Dates that stand
 * for "none" (the year 1, 1899, 1970) were kept as last played and as the start of sessions, which
 * then ran over centuries, and a score past 2^53 cannot be read back. A session with a real end
 * keeps its minutes before it; one with no usable time becomes undated history, and so do minutes
 * a sync counted without a session. No total changes.
 */
export function impossibleValues(db) {
  try {
    if (db.prepare("SELECT 1 FROM settings WHERE key = 'values_checked'").get()) return;
    tx(db, () => {
      for (const col of ['last_played_at', 'first_played_at']) db.prepare(`UPDATE entries SET ${col} = NULL WHERE ${col} < ?`).run(FIRST_DATE);
      db.prepare("UPDATE entries SET hist = json_remove(hist, '$.last_played_at') WHERE json_valid(hist) AND json_extract(hist, '$.last_played_at') < ?").run(FIRST_DATE);
      db.exec('UPDATE achievements SET points = NULL WHERE points > 1000000000; UPDATE achievements SET sort = NULL WHERE sort > 1000000000; UPDATE entries SET ach_total = NULL WHERE ach_total > 1000000000;');
      const fit = db.prepare('UPDATE sessions SET started_at = ?, window_start = ?, window_end = ? WHERE id = ?');
      for (const s of db.prepare("SELECT id, entry_id, minutes, ended_at FROM sessions WHERE kind = 'play' AND COALESCE(started_at, window_start) < ?").all(FIRST_DATE)) {
        const start = s.ended_at - s.minutes * 60_000;
        if (start >= FIRST_DATE) { fit.run(start, start, s.ended_at, s.id); continue; }
        db.prepare('DELETE FROM sessions WHERE id = ?').run(s.id);
        db.prepare("INSERT INTO sessions(entry_id, source, kind, minutes, note, created_at) VALUES (?, 'inferred', 'baseline', ?, 'Undated history', ?)").run(s.entry_id, s.minutes, Date.now());
        db.prepare('UPDATE entries SET baseline_min = baseline_min + ?, inferred_v = 0 WHERE id = ?').run(s.minutes, s.entry_id);
      }
      db.exec("UPDATE sessions SET ended_at = NULL WHERE started_at IS NULL AND ended_at IS NOT NULL AND source IN ('sync', 'api')");
      // minutes a sync added to a total without placing them anywhere (delta.js, a gap of seconds)
      // (history not dated yet, right after an upgrade, is not lost: baseline_min holds it)
      for (const e of db.prepare(`SELECT e.id, e.playtime_min - e.baseline_min - COALESCE(SUM(CASE WHEN s.source != 'inferred' THEN s.minutes END), 0) lost FROM entries e LEFT JOIN sessions s ON s.entry_id = e.id
          WHERE e.account_id IS NOT NULL GROUP BY e.id HAVING lost >= 1 AND e.playtime_min > COALESCE(SUM(s.minutes), 0)`).all()) {
        db.prepare("INSERT INTO sessions(entry_id, source, kind, minutes, note, created_at) VALUES (?, 'sync', 'baseline', ?, 'Undated history', ?)").run(e.id, e.lost, Date.now());
      }
      // half a minute of history, from a new game split between today and before: a minute too many
      db.exec(`UPDATE entries SET inferred_v = 0, baseline_min = MAX(0, playtime_min - (SELECT COALESCE(SUM(minutes), 0) FROM sessions WHERE entry_id = entries.id AND source != 'inferred'))
        WHERE baseline_min != CAST(baseline_min AS INTEGER)`);
      db.exec("INSERT INTO settings(key, value) VALUES ('values_checked', '1')");
    });
  } catch { /* a read-only copy: put right by the device that writes it */ }
}

/**
 * Keep SQLite's table statistics (sqlite_stat1) current, so its planner picks the right index. With
 * none, a game's sessions were found by walking every play session (sessions_kind_time) instead of
 * the game's few entries: 90 ms a game, 1.5 s for the Improve history page. ANALYZE reads a sample
 * of each index (analysis_limit), a few milliseconds on a large library; later calls (after syncs)
 * only re-analyze tables that have grown or shrunk a lot. Statistics change plans, never answers.
 * A read-only copy (Apple TV's iCloud library) keeps the statistics the iPhone stored in it.
 */
export function plannerStats(db) {
  try {
    db.exec('PRAGMA analysis_limit = 1000');
    const known = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'sqlite_stat1'").get();
    if (known) statsOutgrown(db); // (optimize alone passes over tables this connection has not read yet)
    db.exec(known ? 'PRAGMA optimize' : 'ANALYZE');
    measured.delete(db);
  } catch { /* read-only, or busy: the plans stay as they were */ }
}

/** The library's size when its statistics were taken. (The highest id, not a count: found at once.) */
const measured = new WeakMap();
const sizes = (db) => db.prepare('SELECT (SELECT MAX(id) FROM games) games, (SELECT MAX(id) FROM entries) entries, (SELECT MAX(id) FROM sessions) sessions').get();
const takenAt = (db) => db.prepare(`SELECT MAX(CASE tbl WHEN 'games' THEN n END) games, MAX(CASE tbl WHEN 'entries' THEN n END) entries, MAX(CASE tbl WHEN 'sessions' THEN n END) sessions
  FROM (SELECT tbl, CAST(stat AS INTEGER) n FROM sqlite_stat1)`).get();

/**
 * When a write made the library many times larger (a game or two tried by hand, then Steam's 3,000 or a
 * CSV): take the statistics again at once, also in the middle of that write. By the old ones every table
 * still had a row or two, so the planner read all games once for each game: 30 seconds for the Library with
 * nothing else answered meanwhile, until services/prepare.js found a quiet moment. A library that never
 * had statistics has none to be stale.
 */
export function statsOutgrown(db) {
  try {
    if (!measured.has(db)) {
      if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'sqlite_stat1'").get()) return;
      measured.set(db, takenAt(db));
    }
    const was = measured.get(db); const now = sizes(db);
    if (!Object.keys(now).some((t) => now[t] >= 200 && now[t] > 4 * (was[t] || 0))) return;
    db.exec('PRAGMA analysis_limit = 1000; ANALYZE');
    measured.set(db, now);
  } catch { /* read-only, busy or a full disk: slower, never wrong */ }
}

/**
 * A library a newer Vestigo has upgraded (a container rolled back to an older image, an old copy of
 * the app opening a newer iCloud library). This build does not know what the newer schema means:
 * writing to it can damage data the newer version keeps. Refused, unless VESTIGO_ALLOW_NEWER_DB=1.
 */
export class NewerDatabaseError extends Error {
  constructor(found, known) {
    super(`This library was upgraded by a newer ${BRAND.name} (database schema ${found}; this version knows up to ${known}). Update ${BRAND.name}, or restore the copy saved before that upgrade (backups/${BRAND.backupStem}-before-v${found}-*.db or earlier). To open it anyway, set ${BRAND.envPrefixes[0]}ALLOW_NEWER_DB=1.`);
    this.name = 'NewerDatabaseError';
    this.found = found;
    this.known = known;
  }
}

export function migrate(db) {
  const at = () => db.prepare('PRAGMA user_version').get().user_version;
  const version = at();
  const allow = /^(1|true|yes)$/i.test(env('ALLOW_NEWER_DB', ''));
  if (version > MIGRATIONS.length && !allow) {
    db.close();
    throw new NewerDatabaseError(version, MIGRATIONS.length);
  }
  for (let v = version; v < MIGRATIONS.length; v++) {
    // (another Vestigo opening the same file, as when a container is replaced: this one waits its turn,
    // and a step the other has made meanwhile is not made again)
    db.exec('BEGIN IMMEDIATE');
    try {
      if (at() > v) { db.exec('COMMIT'); continue; }
      const step = MIGRATIONS[v];
      if (typeof step === 'function') step(db); else db.exec(step);
      db.exec(`PRAGMA user_version = ${v + 1}`);
      db.exec('COMMIT');
    } catch (err) {
      // (a full disk can end the transaction by itself: "cannot rollback" would hide what went wrong)
      try { db.exec('ROLLBACK'); } catch { /* gone already */ }
      throw err;
    }
  }
}

// The same connection and row ids can outlive a complete library restore.
// Unlike a data version, this only changes when the whole library is replaced.
const libraries = new WeakMap();
export function libraryLease(db) {
  const original = libraries.get(db);
  return () => libraries.get(db) === original;
}
export function libraryReplaced(db) {
  libraries.set(db, {});
}

/** Inside a transaction? (db.isTransaction from Node 22.16; tx()'s own depth before that) */
export const inTx = (db) => db.isTransaction ?? (db._inTx > 0);

/** SQLite's "database or disk is full", in words that say what happened and what to do. Any other error as it is. */
export function fullDisk(err) {
  if (err?.errcode !== 13 && !/database or disk is full/.test(err?.message)) return err;
  return Object.assign(new Error('There is no free space on the disk that holds your library, so this was not saved. Free some space, then try again.', { cause: err }), { status: 507 });
}

let savepoints = 0;
const thenable = (v) => v != null && typeof v.then === 'function';
const notAsync = () => new Error('tx() takes a synchronous function: an async one would commit before its awaits ran');

/**
 * Run fn in a transaction: committed when it returns, rolled back when it throws. Nested calls get
 * a savepoint of their own, so an inner step that fails (and is caught by its caller) leaves none
 * of its writes behind, while the outer transaction still commits or rolls back everything.
 * A preview returns the computed result and rolls back even when the function succeeded.
 */
export function tx(db, fn, { preview = false } = {}) {
  if (inTx(db)) {
    const sp = `tx_${++savepoints}`;
    db.exec(`SAVEPOINT ${sp}`);
    try {
      const out = fn();
      if (thenable(out)) throw notAsync();
      if (preview) db.exec(`ROLLBACK TO ${sp}`);
      db.exec(`RELEASE ${sp}`);
      return out;
    } catch (err) {
      // (an error that already ended the whole transaction leaves no savepoint to go back to)
      try { db.exec(`ROLLBACK TO ${sp}`); db.exec(`RELEASE ${sp}`); } catch { /* gone with the transaction */ }
      throw err;
    }
  }
  db.exec('BEGIN IMMEDIATE');
  db._inTx = 1;
  try {
    const out = fn();
    if (thenable(out)) throw notAsync();
    db.exec(preview ? 'ROLLBACK' : 'COMMIT');
    if (preview) measured.delete(db); else statsOutgrown(db); // (a rollback takes statistics back too)
    return out;
  } catch (err) {
    measured.delete(db);
    // (a full disk ends the transaction by itself: "cannot rollback" would hide what went wrong)
    if (inTx(db)) try { db.exec('ROLLBACK'); } catch { /* gone already */ }
    throw err;
  } finally {
    db._inTx = 0;
  }
}
