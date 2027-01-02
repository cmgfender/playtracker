// What removing a linked account would remove, as one token: its copies, their sessions and how many
// achievements each has unlocked. The Accounts page sends the token back with an unlink, so that nobody confirms
// a list that has changed since. The app asks for the accounts each time it opens and every two seconds while a
// sync runs, so the library is read in parts of a few copies, and only the parts that changed are read again.

const SIZE = 5; // copies to a part, as a power of two (32)
const REMOVED = ['id', 'account_id', 'game_id', 'platform', 'ext_id', 'playtime_min', 'excluded'];
const SESSION = ['id', 'entry_id', 'kind', 'minutes', 'started_at', 'ended_at', 'window_start', 'window_end', 'note'];

/**
 * Temporary triggers (as db.js trackPlay) that give a part a new token when something in it changes. Random, not a count:
 * a change rolled back takes its token back with it, and a count would come by the same number again.
 * (Deleted and written anew, not INSERT OR REPLACE: inside a trigger, the INSERT OR IGNORE that fired it would win.)
 */
export function trackHoldings(db) {
  const renew = (...ids) => `BEGIN ${ids.map((id) => `DELETE FROM holdings WHERE part = ${id} >> ${SIZE}; INSERT INTO holdings VALUES (${id} >> ${SIZE}, hex(randomblob(8)));`).join(' ')} END`;
  const on = (table, id, columns) => `
    CREATE TEMP TRIGGER holdings_${table}_new AFTER INSERT ON main.${table} ${renew(`NEW.${id}`)};
    CREATE TEMP TRIGGER holdings_${table}_gone AFTER DELETE ON main.${table} ${renew(`OLD.${id}`)};
    CREATE TEMP TRIGGER holdings_${table}_set AFTER UPDATE OF ${columns.join(', ')} ON main.${table}
      WHEN ${columns.map((c) => `OLD.${c} IS NOT NEW.${c}`).join(' OR ')} ${renew(`OLD.${id}`, `NEW.${id}`)};`;
  db.exec(`CREATE TEMP TABLE holdings(part INTEGER PRIMARY KEY, token TEXT NOT NULL);
    ${on('entries', 'id', REMOVED)}${on('sessions', 'entry_id', SESSION)}${on('achievements', 'entry_id', ['entry_id', 'unlocked'])}`);
}

/** A reader of accounts' tokens: (account id) -> string. `stamp(fields)` is the caller's digest. */
export function holdingsReader(db, stamp) {
  const parts = db.prepare(`SELECT DISTINCT id >> ${SIZE} part FROM entries WHERE account_id = ? ORDER BY 1`);
  // (the sessions are put together in SQLite: one object a session over the iPhone's bridge is slow)
  const read = db.prepare(`SELECT e.id, e.game_id, e.platform, e.ext_id, e.playtime_min, e.excluded,
      (SELECT COUNT(*) FROM achievements WHERE entry_id = e.id AND unlocked = 1) AS unlocked,
      (SELECT json_group_array(json_array(s.id, s.kind, s.minutes, s.started_at, s.ended_at,
        s.window_start, s.window_end, s.note)) FROM sessions s WHERE s.entry_id = e.id) AS history
      FROM entries e WHERE e.account_id = ? AND e.id >= ? AND e.id < ? ORDER BY e.id`);
  let tokens = null; let outside = null;
  // (a library opened by other means than openDb has no triggers: there every part is read each time)
  try { tokens = db.prepare('SELECT part, token FROM temp.holdings'); outside = db.prepare('SELECT data_version v FROM pragma_data_version'); } catch { /* see above */ }
  let seen = null; // data_version: another program's changes run no triggers here
  let kept = new Map(); // account id -> Map part -> { token, digest }
  return (id) => {
    const v = outside?.get().v;
    if (!tokens || v !== seen) { kept = new Map(); seen = v; }
    const now = new Map(tokens?.all().map((r) => [r.part, r.token]));
    const before = kept.get(id); const after = new Map();
    for (const { part } of parts.all(id)) {
      const token = now.get(part) ?? null;
      const had = before?.get(part);
      after.set(part, had && had.token === token ? had : { token, digest: stamp(read.all(id, part * 2 ** SIZE, (part + 1) * 2 ** SIZE)) });
    }
    kept.set(id, after);
    return stamp([...after].map(([part, { digest }]) => [part, digest]));
  };
}
