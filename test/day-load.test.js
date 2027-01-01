import test from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { createDayLoad } from '../src/services/inference.js';

const at = (day) => new Date(`${day}T00:00:00`).getTime();

test('a game dated alone finds the same room on each day as in a big batch, reading only the years it asks about', () => {
  const db = openDb(':memory:');
  const game = Number(db.prepare("INSERT INTO games(title, norm_title, created_at, updated_at) VALUES ('A', 'a', 0, 0)").run().lastInsertRowid);
  const entry = (n) => Number(db.prepare("INSERT INTO entries(game_id, platform, ext_id, title, first_seen_at) VALUES (?, 'steam', ?, 'A', 0)").run(game, String(n)).lastInsertRowid);
  const mine = entry(1); const other = entry(2);
  const session = Number(db.prepare("INSERT INTO sessions(entry_id, source, kind, minutes, created_at) VALUES (?, 'sync', 'play', 1, 0)").run(other).lastInsertRowid);
  const day = db.prepare('INSERT INTO play_days(session_id, entry_id, game_id, platform, excluded, estimated, day, minutes) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  for (const d of ['2004-01-01', '2004-12-31', '2005-01-01', '2024-02-29']) {
    day.run(session, other, game, 'steam', 0, 0, d, 100);
    day.run(session, other, game, 'steam', 0, 1, d, 40); // another game's estimate takes room
    day.run(session, mine, game, 'steam', 0, 0, d, 30); // tracked play of its own too
    day.run(session, mine, game, 'steam', 0, 1, d, 200); // its own old estimate does not
    day.run(session, other, game, 'steam', 1, 0, d, 300); // nor does a copy left out
  }
  const alone = createDayLoad(db, [mine]);
  const batch = createDayLoad(db, [mine, ...Array.from({ length: 50 }, (_, i) => 1000 + i)]);
  const days = ['2003-12-31', '2004-01-01', '2004-06-01', '2004-12-31', '2005-01-01', '2024-02-29', '2024-03-01'];
  const rooms = (load) => days.map((d) => load.room(at(d)));
  // (added before the year was asked about, and over a New Year)
  const chunks = [{ start: at('2004-12-30'), end: at('2005-01-03') - 1, minutes: 400 }];
  alone.add(chunks); batch.add(chunks);
  assert.deepEqual(rooms(alone), rooms(batch));
  assert.equal(alone.room(at('2004-01-01')), 720 - 170);
  assert.equal(Math.round(alone.room(at('2005-01-01'))), 720 - 170 - 100);
  db.close();
});
