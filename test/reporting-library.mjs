// A small made-up library for the tests of what goes to other services.
import { openDb } from '../src/db.js';
import { Settings } from '../src/services/settings.js';

export function library() {
  const db = openDb(':memory:');
  const account = Number(db.prepare("INSERT INTO accounts(platform, name, created_at, config, state) VALUES ('steam', 'Mine', 1, '{}', '{}')").run().lastInsertRowid);
  const add = (title, { status = 'playing', minutes = 90, last = new Date(2025, 4, 20, 21).getTime(), igdb = null, tags = [], platform = 'steam', ext = null, ...rest } = {}) => {
    const id = Number(db.prepare('INSERT INTO games(title, norm_title, status, created_at, updated_at) VALUES (?, ?, ?, 1, 1)').run(title, title.toLowerCase(), status).lastInsertRowid);
    for (const [k, v] of Object.entries(rest)) db.prepare(`UPDATE games SET ${k} = ? WHERE id = ?`).run(v, id);
    db.prepare('INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, last_played_at, first_seen_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1)').run(account, id, platform, ext || String(1000 + id), title, minutes, last);
    if (igdb) db.prepare("INSERT INTO game_meta(game_id, igdb_id, matched_by, url, release_date, fetched_at) VALUES (?, ?, 'title', ?, ?, 1)").run(id, igdb, `https://www.igdb.com/games/${title.toLowerCase().replace(/\W+/g, '-')}`, Date.UTC(2020, 8, 17));
    for (const [kind, name] of tags) db.prepare('INSERT INTO game_tags(game_id, kind, name) VALUES (?, ?, ?)').run(id, kind, name);
    return id;
  };
  return { db, add, settings: new Settings(db) };
}
