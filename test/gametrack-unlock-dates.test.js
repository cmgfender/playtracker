import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { applyItems, parseAccount } from '../src/services/sync.js';
import { Settings } from '../src/services/settings.js';
import { importGameTrack } from '../src/services/gametrack.js';

const first = '2023-05-10T12:00:00.000Z';
const second = '2025-07-11T15:00:00.000Z';
const games = [{uuid: 'g', title: 'Two editions', hours_played: '10'}];
const tables = {
  psn: {
    title: 'playstation_games', goals: 'game_trophies',
    copy: i => ({ game_uuid:'g', title_id:'CUSA' + i, np_communication_id:'NPWR' + i + '_00', play_duration: '5' }),
    goal: (i, at, earned = 'true') => ({ playstation_game_npid:'NPWR' + i + '_00', trophy_id: '1', name:'First steps', earned, earn_date:at }),
    locked: '0',
  },
  steam: {
    title: 'steam_games', goals: 'steam_achievements',
    copy: i => ({ game_uuid:'g', appid: String(40 + i), playtime_forever:'300' }),
    goal: (i, at, achieved = 'true') => ({ steam_game_appid:String(40 + i), name:'First steps', achieved, unlock_time:at }),
    locked: 'false',
  },
  xbox: {
    title: 'xbox_games', goals: 'xbox_achievements',
    copy: i => ({ game_uuid:'g', title_id:String(70 + i) }),
    goal: (i, at, progress_state = 'Achieved') => ({ xbox_game_title_id:String(70 + i), name:'First steps', progress_state, time_unlocked:at }),
    locked: 'NotAchieved',
  },
};

function library(t) {
  const db = openDb(':memory:');
  t.after(() => db.close());
  const settings = new Settings(db).all();
  const anchors = () => db.prepare('SELECT hist FROM entries ORDER BY ext_id').all().map(r => JSON.parse(r.hist).anchors ?? []);
  return {db, settings, anchors};
}

for (const [platform, spec] of Object.entries(tables)) {
  const {title, goals, copy, goal, locked} = spec;
  test(platform + ' locked rows cannot date play even when they carry timestamps', t => {
    const {db, settings, anchors} = library(t);
    importGameTrack(db, {games, [title]:[copy(1)], [goals]:[goal(1, first, locked)]}, {settings});
    assert.equal(db.prepare('SELECT unlocked FROM achievements').get().unlocked, 0);
    assert.deepEqual(anchors(), [[]]);
  });

  test(platform + ' two linked title IDs get only their own unlock dates', t => {
    const {db, settings, anchors} = library(t);
    db.prepare("INSERT INTO accounts(platform, name, config, enabled, created_at) VALUES (?, 'Owner', '{}', 1, 1)").run(platform);
    const account = parseAccount(db.prepare('SELECT * FROM accounts').get());
    const copies = [copy(1), copy(2)];
    applyItems(db, account, copies.map(r => ({
      extId: r.title_id || r.appid, title: games[0].title, playtimeMin: 300, lastPlayedAt: Date.UTC(2025, 10, 1),
    })), {settings, now:Date.now(), initial:true});
    for (const list of [copies, [...copies].reverse()]) {
      importGameTrack(db, {games, [title]:list, [goals]:[goal(1, first), goal(2, second)],
        diary: [{game_uuid:'g', source:platform, kind:'session', hours_played:'1', date:'2024-01-01T00:00:00Z'}]}, {settings});
      assert.deepEqual(anchors(), [[Date.parse(first)], [Date.parse(second)]]);
      assert.equal(db.prepare('SELECT SUM(playtime_min) AS m FROM entries').get().m,600);
    }
  });

  test(platform + ' a real unlock in epoch seconds dates play as well as the achievement', t => {
    const {db, settings, anchors} = library(t);
    importGameTrack(db, {games, [title]:[copy(1)], [goals]:[goal(1, String(Date.parse(first) / 1000))]}, {settings});
    assert.equal(db.prepare('SELECT unlocked_at FROM achievements').get().unlocked_at, Date.parse(first));
    assert.deepEqual(anchors(), [[Date.parse(first)]]);
  });
}

test('a legacy Xbox ID still dates the only linked modern title', t => {
  const {db, settings, anchors} = library(t);
  db.prepare("INSERT INTO accounts(platform, name, config, enabled, created_at) VALUES ('xbox', 'Owner', '{}', 1, 1)").run();
  const account = parseAccount(db.prepare('SELECT * FROM accounts').get());
  applyItems(db, account, [{extId:'91', title:games[0].title, playtimeMin:600}], {settings, now:Date.now(), initial:true});
  importGameTrack(db, {games, xbox_games:[{...tables.xbox.copy(1), modern_title_id:'91'}],
    xbox_achievements:[tables.xbox.goal(1, first)]}, {settings});
  assert.deepEqual(anchors(), [[Date.parse(first)]]);
  assert.equal(db.prepare('SELECT unlocked FROM achievements').get().unlocked,1);
});

test('a timestamp without an achievement name still dates play without inventing a goal', t => {
  const {db, settings, anchors} = library(t);
  importGameTrack(db, {games, steam_games:[tables.steam.copy(1)],
    steam_achievements:[{steam_game_appid:'41', unlock_time:first}]}, {settings});
  assert.deepEqual(anchors(), [[Date.parse(first)]]);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM achievements').get().n,0);
});
