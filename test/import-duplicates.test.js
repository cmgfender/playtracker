// Two rows of one game are one game with what both rows say; two games of one name stay two.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './suite/helpers/import-export-harness.js';

const rowsOf = (h) => h.db.prepare(`SELECT g.title, g.status, g.rating, g.notes, COALESCE(g.beaten_on, g.completed_on) done, e.playtime_min, m.igdb_id
  FROM games g JOIN entries e ON e.game_id = g.id LEFT JOIN game_meta m ON m.game_id = g.id ORDER BY e.playtime_min DESC`).all().map((r) => Object.values(r));
async function library(t) { const h = await startApp(); t.after(() => h.close()); return h; }

test('HowLongToBeat: a backlog row and a finished one of the same game', async (t) => {
  const h = await library(t);
  await h.ok(h.importCsv('Title,Platform,Storefront,Playing,Backlog,Replays,Custom,Completed,Retired,Stalled,Review,Review Notes,General Notes,Progress,Main Story,Main + Extras,Completionist,Completed\n'
    + 'Hades,PC,Steam,,X,,,,,,0,,,--,--,--,--,\nHades,PC,Steam,,,,,X,,,90,great,,--,20:00:00,--,--,2021-05-06\n'));
  assert.deepEqual(rowsOf(h), [['Hades', 'beaten', 9, 'great', '2021-05-06', 1200, null]]);
});

test('Playnite: the row that was played says how it went', async (t) => {
  const h = await library(t);
  await h.ok(h.importCsv('Name,Sources,Platforms,Time Played,Last Played,Completion Status,User Score,Favorite,Hidden\n'
    + 'Hades,Epic,PC (Windows),0,,Plan to Play,,False,True\nHades,Epic,PC (Windows),36000,2024-02-03,Completed,95,True,False\n'));
  assert.deepEqual(rowsOf(h), [['Hades', 'completed', 9.5, null, null, 600, null]]);
  assert.equal(h.db.prepare('SELECT hidden FROM games').get().hidden, 0, 'hidden only when every row is');
});

const HEAD = '"media_id","source","media_type","title","image","season_number","episode_number","score","progress","status","start_date","end_date","notes","progressed_at"\n';
const DOOMS = `${HEAD}"7","igdb","game","Doom","","","","8","10h 00min","Completed","2020-01-01","2020-02-01","old",""\n"9","igdb","game","Doom","","","","6","20h 00min","Dropped","2021-01-01","","new",""\n`;
const BOTH = [['Doom', 'dropped', 6, 'new', null, 1200, 9], ['Doom', 'completed', 8, 'old', '2020-02-01', 600, 7]];

test('Yamtrack: two games called Doom stay two, each with its hours, notes and IGDB entry', async (t) => {
  const h = await library(t);
  await h.ok(h.post('/import/yamtrack', DOOMS));
  assert.deepEqual(rowsOf(h), BOTH);
  await h.ok(h.post('/import/yamtrack', DOOMS));
  assert.deepEqual(rowsOf(h), BOTH, 'the same file again changes nothing');
  await h.ok(h.post('/import/yamtrack', DOOMS.replace('10h 00min', '30h 00min')));
  assert.deepEqual(rowsOf(h).map((r) => [r[5], r[6]]), [[1800, 7], [1200, 9]], 'later hours go to their own game');
});

test('Yamtrack: they also stay two in a library restored from Vestigo’s export', async (t) => {
  const a = await library(t); const b = await library(t);
  await a.ok(a.post('/import/yamtrack', DOOMS));
  await b.ok(b.post('/import', (await a.get('/export')).data));
  await b.ok(b.post('/import/yamtrack', DOOMS));
  assert.deepEqual(rowsOf(b).map((r) => r.slice(0, 6)), BOTH.map((r) => r.slice(0, 6)));
});

test('Yamtrack: the Doom an account tracks takes its own row, not the other game’s', async (t) => {
  const h = await library(t);
  h.db.exec(`INSERT INTO accounts(id, platform, name, created_at) VALUES (1, 'steam', 'me', 1);
    INSERT INTO games(id, title, norm_title, created_at, updated_at) VALUES (1, 'Doom', 'doom', 1, 1);
    INSERT INTO entries(game_id, account_id, platform, ext_id, title, playtime_min, baseline_min, first_seen_at) VALUES (1, 1, 'steam', '2280', 'Doom', 600, 600, 1);
    INSERT INTO game_meta(game_id, igdb_id, matched_by, locked, fetched_at, tries) VALUES (1, 7, 'steam', 0, 1, 0);`);
  for (let i = 0; i < 2; i++) await h.ok(h.post('/import/yamtrack', DOOMS));
  assert.deepEqual(rowsOf(h), BOTH);
});
