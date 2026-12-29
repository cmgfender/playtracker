// The answers about a whole library are kept through every save they do not read (services/stats.js
// libraryMemo; db.js LIBRARY_READS lists what they do). A column missing from that list would show an
// old answer with nothing to say so, so here every column of every table they read is changed in turn
// and rows are added and removed: every page must answer like another server
// on the same file, which keeps nothing past the change.
process.env.TZ = 'America/New_York';

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../../src/server.js';
import { LIBRARY_READS } from '../../src/db.js';
import { libraryMemo, unmarkedMemo, listMemo, storyMemo, ownedMemo, sessionMemo, titleMemo, copyTitleMemo } from '../../src/services/stats.js';
import { rebuildRollups, flushRollups } from '../../src/services/rollup.js';
import { clock, local } from './helpers/sessions-stats-harness.js';

const MIN = 60_000; const DAY = 1440 * MIN;
const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kept-library-'));
const file = path.join(dir, 'library.db');
const PAGES = ['/summary', '/stats?range=all', '/stats?range=year:2025&platform=steam', '/stats/lifetime', '/stats/year/2025', '/stats/years', '/stats/heatmap?year=2025',
  '/stats/facts?limit=50', '/stats/milestones?limit=200', '/stats/records', '/stats/findings?range=all', '/stats/timeline?range=all', '/stats/punchcard', '/stats/library', '/stats/tags',
  '/stats/pace', '/stats/platforms', '/stats/backlog', '/stats/session-lengths', '/stats/year-over-year', '/stats/style?range=all', '/stats/trophy-case', '/stats/secret-trophies', '/stats/achievements',
  '/achievements/overview', '/legends', '/legends/career/all', '/franchises', '/franchises/halo', '/showcase', '/suggest?mode=auto&count=3&seed=4', '/glance', '/games/1', '/games/1/stats', '/games/1/stats?group=week&estimates=exclude', '/stats?range=all&game_id=1', '/stats/heatmap?year=2025&game_id=1', '/games?limit=5', '/games?limit=5&sort=trending&played=true', '/games/2/checkup',
  '/librarian', '/librarian/checkup', '/statuses/suggestions', '/duplicates'];
const steady = (v) => JSON.stringify(v, (k, x) => (/^(generated_at|now|as_of|server_time)$/.test(k) ? undefined : x));

let kept; let afresh;
async function serve() {
  const { server, app, close } = createApp({ dbFile: file, password: '', log: quiet, scheduler: false });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;
  const send = async (method, p, body) => {
    const res = await fetch(base + p, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body && JSON.stringify(body) });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  };
  return { db: app.db, close, send };
}
/** Every page of the one that keeps its answers against the one that cannot. */
async function same(what) {
  for (const p of PAGES) {
    const [a, b] = [await kept.send('GET', p), await afresh.send('GET', p)];
    assert.ok(a.status < 500, `${p} after ${what}: ${a.status}`);
    assert.equal(steady(a), steady(b), `${p} after ${what}`);
  }
}

before(async () => {
  clock.install(local(2026, 12, 22, 14, 0));
  kept = await serve();
  const now = Date.now(); const { db } = kept; const platforms = ['steam', 'xbox', 'psn', 'nintendo'];
  const titles = ['Halo 2', 'Halo 3', 'Halo Infinite', 'Portal', 'Portal 2', 'Hades', 'Hades II', 'Doom', 'Doom Eternal', 'Celeste', 'Fable', 'Fable II'];
  await kept.send('POST', '/import', { games: titles.map((title, i) => ({ title, platform: platforms[i % 4], playtime_minutes: 300 + i * 400, last_played: new Date(now - i * 40 * DAY).toISOString() })) });
  await kept.send('POST', '/import', { games: titles.slice(0, 3).map((title, i) => ({ title, platform: platforms[(i + 1) % 4], playtime_minutes: 90 + i })) });
  const entries = db.prepare('SELECT id FROM entries').all().map((e) => e.id);
  db.exec('BEGIN');
  const sit = db.prepare("INSERT INTO sessions(entry_id, minutes, window_start, window_end, started_at, ended_at, kind, source, created_at) VALUES (?, ?, ?, ?, ?, ?, 'play', 'sync', ?)");
  for (let i = 0; i < 260; i++) { const m = 20 + (i * 37) % 200; const end = now - DAY - i * 2.6 * DAY - (i % 9) * 77 * MIN; const timed = i % 3; sit.run(entries[(i * 7) % entries.length], m, end - m * MIN, end, timed ? end - m * MIN : null, timed ? end : null, end); }
  const unlock = db.prepare("INSERT INTO achievements(entry_id, ach_id, name, unlocked, unlocked_at, rarity, points, grade, first_seen_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 1)");
  for (let i = 0; i < 240; i++) { const on = i % 4 ? 1 : 0; unlock.run(entries[i % entries.length], `a${i}`, `Unlock ${i}`, on, on ? now - i * 3 * DAY : null, (i * 13) % 100, 5 * (i % 9), ['bronze', 'gold', 'platinum', null][i % 4]); }
  for (const g of db.prepare('SELECT id, title FROM games').all()) {
    db.prepare(`INSERT INTO game_meta(game_id, igdb_id, matched_by, name, slug, release_date, rating, rating_count, ttb_main, ttb_extra, ttb_complete, cover_image, tries, fetched_at)
      VALUES (?, ?, 'title', ?, ?, ?, 80, 9, 600, 900, 1500, 'co1', 0, ?) ON CONFLICT(game_id) DO NOTHING`).run(g.id, 1000 + g.id, g.title, `slug-${g.id}`, Date.UTC(2004 + g.id, 3, 9), now);
    for (const [kind, name] of [['genre', g.id % 2 ? 'Shooter' : 'Platform'], ['developer', g.id % 3 ? 'Bungie' : 'Valve'], ['theme', 'Science fiction'], ['platform', 'Xbox']]) db.prepare('INSERT OR IGNORE INTO game_tags(game_id, kind, name) VALUES (?, ?, ?)').run(g.id, kind, name);
  }
  const says = ['playing', 'beaten', 'completed', 'backlog', 'unset', 'dropped'];
  db.exec("UPDATE games SET beaten_on = '2025-05-0' || (1 + id % 9) WHERE id % 6 IN (1, 2)");
  for (const g of db.prepare('SELECT id FROM games').all()) db.prepare('UPDATE games SET status = ? WHERE id = ?').run(says[g.id % 6], g.id);
  db.exec('COMMIT');
  rebuildRollups(db);
  afresh = await serve();
});
after(async () => { await kept?.close(); await afresh?.close(); clock.uninstall(); fs.rmSync(dir, { recursive: true, force: true }); });

/** Another value this column could hold. */
const OTHER = {
  'games.status': "CASE status WHEN 'beaten' THEN 'playing' ELSE 'beaten' END", 'games.started_on': "'2024-02-03'", 'games.beaten_on': "'2025-08-09'", 'games.completed_on': "'2025-10-11'", 'games.dropped_on': "'2025-11-12'",
  'games.title': "title || ' Redux'", 'games.rating': '7', 'games.hidden': '1 - hidden', 'games.favorite': '1 - favorite', 'games.merge_locked': '1 - merge_locked',
  'entries.excluded': '1 - excluded', 'entries.platform': "CASE platform WHEN 'steam' THEN 'gog' ELSE 'steam' END", 'entries.account_id': null,
  'entries.game_id': 'game_id % 11 + 1', 'entries.meta': "json_set(COALESCE(NULLIF(meta, ''), '{}'), '$.played_on', 'Xbox 360', '$.device', 'XboxSeries')", 'entries.hist': "json_set(COALESCE(NULLIF(hist, ''), '{}'), '$.first_played_at', 1500000000000, '$.release_at', 1400000000000)",
  'sessions.kind': "CASE kind WHEN 'play' THEN 'estimate' ELSE 'play' END", 'sessions.source': "CASE source WHEN 'sync' THEN 'import' ELSE 'sync' END", 'sessions.sync_id': null, 'sessions.basis': "'gap'", 'sessions.confidence': "'low'",
  'sessions.entry_id': 'entry_id % 14 + 1', 'achievements.entry_id': 'entry_id % 14 + 1', 'achievements.unlocked': '1 - unlocked', 'achievements.grade': "'silver'", 'achievements.hidden': '1',
  'game_meta.game_id': null, 'game_meta.cover_image': "'co2'", 'game_tags.game_id': 'game_id % 11 + 1', 'game_tags.kind': "CASE kind WHEN 'genre' THEN 'theme' ELSE 'genre' END",
};
const TIMES = /(_at|_start|_end|_date|_time|_since|_seen)$/;

test('every column of every table they read, changed in turn: each page says what it would afresh', async () => {
  const { db } = kept; let changed = 0;
  const listed = new Set(Object.values(LIBRARY_READS).flatMap((r) => r.columns.map((c) => `${r.table}.${c}`)));
  const state = () => JSON.stringify(db.prepare('SELECT * FROM temp.play_state').get());
  await same('nothing');
  for (const table of new Set(Object.values(LIBRARY_READS).map((r) => r.table))) {
    for (const { name, type } of db.prepare(`PRAGMA table_info(${table})`).all()) {
      const col = `${table}.${name}`;
      if (name === 'id' || OTHER[col] === null) continue; // (never changed by an update, or needs a row elsewhere)
      const to = OTHER[col] ?? (type === 'TEXT' ? `COALESCE(${name}, '') || 'x'` : TIMES.test(name) ? `COALESCE(${name}, ${Date.now()}) - ${9 * DAY}` : `COALESCE(${name}, 0) + 3`);
      const was = state();
      const { changes } = db.prepare(`UPDATE OR IGNORE ${table} SET ${name} = ${to} WHERE ${table === 'game_tags' ? 'game_id' : 'rowid'} % 3 = ${changed % 3}`).run();
      assert.ok(changes, `${col} changed`);
      flushRollups(db);
      changed++;
      // one that is listed drops the lot, which a look at the state shows; one that is not must make no difference to any page
      if (listed.has(col)) assert.notEqual(state(), was, `${col} drops what was kept`);
      else await same(col);
    }
  }
  assert.ok(changed > 80, `${changed} columns`);
  await same('all of them');
});

test('a row taken away or added, in each of them', async () => {
  const { db } = kept;
  for (const [what, sql] of Object.entries({
    'a tag gone': "DELETE FROM game_tags WHERE game_id = 2 AND kind = 'genre'",
    'a tag added': "INSERT INTO game_tags(game_id, kind, name) VALUES (4, 'genre', 'Roguelike')",
    'no details of a game': 'DELETE FROM game_meta WHERE game_id = 3',
    'an achievement gone': 'DELETE FROM achievements WHERE id = 6',
    'a sitting of no minutes': `INSERT INTO sessions(entry_id, minutes, window_end, kind, source, created_at) VALUES (5, 0, ${Date.now() - 3 * DAY}, 'play', 'manual', 1)`,
    'a sitting gone': 'DELETE FROM sessions WHERE id = (SELECT MAX(id) FROM sessions WHERE minutes > 0)',
    'a game without copies': `INSERT INTO games(title, norm_title, created_at, updated_at) VALUES ('Fable III', 'fable 3', ${Date.now()}, 1)`,
  })) {
    db.exec(sql); flushRollups(db);
    await same(what);
  }
  assert.equal((await kept.send('DELETE', '/games/5')).status, 200);
  await same('a game and its copies gone');
});

test('a note, a rating, a setting and a sync that finds nothing new keep them; what they read drops them', async () => {
  const { db } = kept;
  const parts = { library: libraryMemo, unmarked: unmarkedMemo, owned: ownedMemo, lists: listMemo, stories: storyMemo, titles: titleMemo, sessions: sessionMemo, copyTitles: copyTitleMemo };
  const holds = (p) => { let ran = 0; parts[p](db, 'probe', () => { ran++; return 1; }); return !ran; };
  const dropped = (sql) => {
    for (const p of Object.keys(parts)) holds(p);
    db.exec('SAVEPOINT s'); db.exec(sql);
    const out = Object.keys(parts).filter((p) => !holds(p));
    db.exec('ROLLBACK TO s; RELEASE s');
    // (what was worked out inside a change must not stand once it is taken back)
    for (const p of out) assert.ok(!holds(p), `${p}: ${sql}, taken back`);
    return out;
  };
  for (const sql of ["UPDATE games SET notes = 'n', rating = 4, favorite = 1, updated_at = 5 WHERE id = 2", "INSERT INTO settings(key, value) VALUES ('probe', '1')",
    'UPDATE entries SET playtime_min = playtime_min, meta = meta, last_synced_at = 9, ach_at = 9', 'UPDATE achievements SET name = name, unlocked = unlocked, updated_at = 9']) assert.deepEqual(dropped(sql), [], sql);
  assert.deepEqual(dropped("UPDATE games SET status = 'dropped' WHERE id = 1"), ['library']);
  assert.deepEqual(dropped("UPDATE games SET title = 'Other' WHERE id = 1"), ['library', 'unmarked', 'stories', 'titles', 'copyTitles']);
  assert.deepEqual(dropped("DELETE FROM game_tags WHERE game_id = 2"), ['library', 'unmarked', 'titles']);
  assert.deepEqual(dropped('UPDATE entries SET playtime_min = playtime_min + 1 WHERE id = 1'), ['library', 'unmarked', 'owned']);
  assert.deepEqual(dropped('UPDATE entries SET game_id = 2 WHERE id = 1'), ['library', 'unmarked', 'owned', 'stories', 'copyTitles']);
  assert.deepEqual(dropped("UPDATE sessions SET note = 'late' WHERE id = 3"), ['library', 'unmarked', 'sessions']);
  assert.deepEqual(dropped('UPDATE achievements SET unlocked = 1 - unlocked WHERE id = 7'), ['library', 'unmarked', 'owned', 'lists', 'stories']);
});

// SQLite can say which columns a statement reads as it is prepared (Node 24.10 and later; the main run of
// the suite is on 26). Together with the call it was prepared in, that shows a kept answer reading what
// it does not say it reads, also where these few games would not have shown the difference.
test('no kept answer reads a column its rule does not name', { skip: typeof DatabaseSync.prototype.setAuthorizer !== 'function' && 'this Node cannot list the columns' }, async () => {
  const { db } = kept;
  const of = (...parts) => parts.flatMap((p) => LIBRARY_READS[p].columns.map((c) => `${LIBRARY_READS[p].table}.${c}`));
  const all = (table, columns) => columns.map((c) => `${table}.${c}`);
  const play = all('sessions', ['id', 'entry_id', 'source', 'kind', 'basis', 'confidence', 'minutes', 'window_start', 'window_end', 'started_at', 'ended_at', 'sort_time']);
  const unlocks = all('achievements', ['id', 'entry_id', 'unlocked', 'unlocked_at', 'rarity', 'points', 'grade']);
  const copies = all('entries', ['id', 'game_id', 'platform', 'excluded']);
  const counted = ['session_id', 'entry_id', 'day', 'minutes', 'estimated', 'excluded', 'platform', 'basis', 'ends'];
  const may = {
    // (sort_time is worked out from ended_at, window_end and created_at, which sittings names)
    playMemo: play, unlockMemo: [...unlocks, ...copies], sittingMemo: [...play, ...copies], listMemo: unlocks, storyMemo: [...unlocks, ...copies, ...of('lists', 'titles', 'shelf')], sessionMemo: [...of('sittings'), 'sessions.sort_time'], titleMemo: of('titles', 'tags'), ownedMemo: [...play, ...unlocks, ...of('owned')],
    // (of these the days of play too: what tells no game from another names none, a copy's own days not whether it counts)
    daysMemo: all('play_days', ['session_id', 'entry_id', 'day', 'minutes', 'estimated', 'excluded']), countedMemo: [...play, ...all('play_days', counted)],
    countedSittingMemo: [...play, 'sessions.confidence', ...all('entries', ['id', 'platform', 'excluded']), ...all('play_days', counted), ...all('play_hours', ['session_id', 'hour'])],
    // (ach_at, when a list was last read, comes along with a copy's summary and is in none of these answers)
    libraryMemo: [...play, ...unlocks, ...of(...Object.keys(LIBRARY_READS)), 'entries.ach_at'],
    unmarkedMemo: [...play, ...unlocks, ...of(...Object.keys(LIBRARY_READS).filter((p) => p !== 'marks')), 'entries.ach_at'],
  };
  const wrong = new Set(); const seen = new Set(); let page = '';
  const limit = Error.stackTraceLimit; Error.stackTraceLimit = 200;
  db.setAuthorizer((action, table, column) => {
    if (action === 20 && column && /^(games|entries|sessions|achievements|accounts|settings|game_\w+|dismissed_duplicates|suggest_feedback|changes|syncs|snapshots|play_days|play_hours)$/.test(table)) {
      for (const [, rule] of new Error().stack.matchAll(/at (?:Module\.)?(\w+Memo) \(/g)) {
        if (!may[rule] || (table.startsWith('play_') && !may[rule].some((c) => c.startsWith('play_')))) continue;
        seen.add(rule);
        if (!may[rule].includes(`${table}.${column}`)) wrong.add(`${page}: ${rule} reads ${table}.${column}`);
      }
    }
    return 0;
  });
  try {
    for (page of PAGES) {
      db.exec('UPDATE sessions SET minutes = minutes + 1 WHERE id = 1; UPDATE games SET status = \'unset\' WHERE id = 1; UPDATE games SET status = \'playing\' WHERE id = 1; UPDATE achievements SET points = points + 1 WHERE id = 1; UPDATE game_tags SET name = name || \'x\' WHERE game_id = 1');
      await kept.send('GET', page);
    }
  } finally { db.setAuthorizer(null); Error.stackTraceLimit = limit; }
  assert.deepEqual([...wrong], []);
  assert.deepEqual([...seen].sort(), Object.keys(may).sort(), 'every rule was at work');
});
