import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyItems, parseAccount } from '../src/services/sync.js';
import { openDb } from '../src/db.js';
import { Settings } from '../src/services/settings.js';
import { parseCsv } from '../src/services/importer.js';
import { importGameTrack } from '../src/services/gametrack.js';

const psn = 'game_uuid,title_id,np_communication_id,play_duration,play_count';
const nintendo = 'game_uuid,title_id,total_played_minutes';
const steam = 'game_uuid,appid,playtime_forever';
const cases = [
  ['PlayStation total does not repeat per set', psn, ['G,PPSA00001,NPWR1_00,10,3', 'G,PPSA00001,NPWR2_00,10,3'], 600, 3],
  ['PlayStation separately keeps the biggest duration and launch count', psn, ['G,PPSA00001,NPWR1_00,10,2', 'G,PPSA00001,NPWR2_00,5,3'], 600, 3],
  ['PlayStation treats a repeated set as cumulative', psn, ['G,PPSA00001,NPWR1_00,10,3', 'G,PPSA00001,NPWR1_00,4,2'], 600, 3],
  ['PS4 and PS5 title IDs both contribute even with one shared set', psn, ['G,PPSA00001,NPWR1_00,10,3', 'G,CUSA00001,NPWR1_00,4,2'], 840, 5],
  ['PlayStation title IDs without a set still count once', psn, ['G,PPSA00001,,10,3', 'G,PPSA00001,,4,2'], 600, 3],
  ['PlayStation falls back to the set when the title ID is absent', psn, ['G,,NPWR1_00,4,2', 'G,,NPWR1_00,10,3'], 600, 3],
  ['PlayStation a missing title ID cannot duplicate a known set', psn, ['G,PPSA00001,NPWR1_00,10,3', 'G,,NPWR1_00,10,3'], 600, 3],
  ['Nintendo duplicate snapshots do not add', nintendo, ['G,0100,300', 'G,0100,300'], 300],
  ['Nintendo distinct titles add and a repeated ID ignores case', nintendo, ['G,0100AA,240', 'G,0100aa,300', 'G,0100BB,60'], 360],
  ['Steam keeps the longest snapshot', steam, ['G,620,600', 'G,620,100'], 600],
  ['Steam distinct IDs still add', steam, ['G,620,600', 'G,123,120'], 720],
];
for (const [label, header, rows, minutes, launches] of cases) {
  for (const reverse of [false, true]) {
    test(label + (reverse ? ' in reverse order' : ''), t => {
      const db = openDb(':memory:');
      t.after(() => db.close());
      const settings = new Settings(db).all();
      const table = header === psn ? 'playstation_games' : header === steam ? 'steam_games' : 'nintendo_games';
      const read = lines => importGameTrack(db, {
        games: parseCsv('uuid,title,hours_played\nG,An adventure,0'),
        [table]: parseCsv([header, ...lines].join('\n')),
      }, { settings });
      const order = reverse ? [...rows].reverse() : rows;
      for (const lines of [order, [...order].reverse()]) {
        read(lines);
        const stored = db.prepare('SELECT playtime_min, hist FROM entries').all();
        assert.deepEqual(stored.map(r => r.playtime_min), [minutes]);
        assert.equal(db.prepare('SELECT SUM(minutes) AS total FROM sessions').get().total, minutes);
        if (launches) assert.equal(JSON.parse(stored[0].hist).play_count, launches);
        const ids = [...new Set(lines.map(line => line.split(',')[1].toUpperCase()).filter(Boolean))].sort();
        assert.deepEqual(JSON.parse(stored[0].hist).titles ?? [], ids);
      }
    });
  }
}

test('three trophy sets are one piece of evidence when choosing which player to update', t => {
  const db = openDb(':memory:');
  t.after(() => db.close());
  const settings = new Settings(db).all();
  const games = ['Lake', 'Snow', 'River', 'Daybreak'].map((title, i) => ({uuid: String(i), title}));
  const link = (name, minutes) => {
    const id = db.prepare("INSERT INTO accounts(platform, name, config, enabled, created_at) VALUES ('psn', ?, '{}', 1, 1)").run(name).lastInsertRowid;
    const account = parseAccount(db.prepare('SELECT * FROM accounts WHERE id=?').get(id));
    applyItems(db, account, games.map(({title}, i) => ({
      extId: 'CUSA' + i, title, playtimeMin: minutes[i], lastPlayedAt: Date.UTC(2025, 4, 1),
    })), { settings, now: Date.now(), initial: true });
    return () => db.prepare('SELECT playtime_min FROM entries WHERE account_id=? ORDER BY ext_id').all(id).map(x => x.playtime_min);
  };
  const a = link('A', [600, 300, 300, 60]);
  const b = link('B', [900, 720, 840, 120]);
  const playstation_games = [0, 0, 0, 1, 2, 3].map((i, n) => ({
    game_uuid: String(i), title_id: 'CUSA' + i, np_communication_id: 'NPWR' + n + '_00',
    play_duration: String([10, 12, 14, 6][i]),
  }));
  for (const list of [playstation_games, [...playstation_games].reverse()]) {
    importGameTrack(db, { games, playstation_games: list }, { settings });
    assert.deepEqual(a(), [600, 300, 300, 60]);
    assert.deepEqual(b(), [900, 720, 840, 360]);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM entries WHERE account_id IS NULL').get().n, 0);
  }
});
