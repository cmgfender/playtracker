import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { clock, local, startApp, guardNetwork, restoreNetwork, addGame, logSession } from './suite/helpers/sessions-stats-harness.js';
import { timeMachine } from '../src/services/showcase.js';

let h;
beforeEach(async () => {
  guardNetwork();
  clock.install(local(2026, 3, 18, 15));
  h = await startApp();
});
afterEach(async () => {
  try { await h?.close(); } finally { clock.uninstall(); restoreNetwork(); }
});

async function tracked(title, minutes, day = 1) {
  const id = await addGame(h, title);
  await logSession(h, id, local(2025, 6, day, 10), minutes);
  h.db.prepare("INSERT INTO game_meta(game_id,igdb_id,matched_by,name,release_date,fetched_at) VALUES (?,?, 'title',?,?,0)")
    .run(id, id, title, Date.UTC(2003, 6, 1));
  return id;
}

test('a broken release timestamp cannot take down the full TV showcase', async () => {
  for (let n = 1; n <= 12; n++) await tracked('Orbit '+n, 134, n);
  const broken = await tracked('Damaged', 248);
  h.db.prepare('UPDATE game_meta SET release_date = ? WHERE game_id = ?').run(9e15, broken);
  const response = await h.call('GET', '/showcase');
  assert.equal(response.status, 200);
  assert.equal(response.body.time_machine.games.length, 12);
  assert.ok(!response.body.time_machine.games.some(g => g.game_id === broken));
});

test('an invalid first day does not cost the next valid game its place', async () => {
  for (let n = 1; n <= 11; n++) await tracked('Orbit '+n, 120, n);
  const invalid = await tracked('Broken day', 365);
  const good = await tracked('Ordinary', 130);
  h.db.prepare("UPDATE play_days SET day='2025-02-29' WHERE game_id=?").run(invalid);
  const frame = timeMachine(h.db, { limit: 12 });
  assert.equal(frame.games[0].game_id, good);
});

test('tomorrow cannot dominate the title list, total or platform until it arrives', async () => {
  for (let n = 1; n <= 11; n++) await tracked('Orbit '+n, 120, n);
  const id = await tracked('Right now', 145);
  await logSession(h, id, local(2025, 6, 3, 9), 240);
  h.db.prepare("UPDATE play_days SET day='2026-03-19', platform='xbox' WHERE game_id=? AND day='2025-06-03'").run(id);
  const first = timeMachine(h.db, { limit: 12 }).games[0];
  assert.equal(first.minutes, 145);
  assert.notEqual(first.platform, 'xbox');
  clock.set(local(2026, 3, 19, 15));
  const next = timeMachine(h.db, { limit: 12 }).games[0];
  assert.equal(next.minutes, 385);
  assert.equal(next.platform, 'xbox');
});

async function edition(title, system, first, release, match = title) {
  const {id} = await h.post('/games', {title, played_on:system, merge:false});
  await logSession(h,id,first,235);
  if (release) h.db.prepare("INSERT INTO game_meta(game_id,igdb_id,matched_by,name,release_date,fetched_at) VALUES (?,?, 'title',?,?,0)")
    .run(id,id,match,release);
  return id;
}

test('Time Machine respects the actual console and keeps matching names on separate releases', async () => {
  for (let n=1;n<=12;n++) await tracked('Orbit '+n, 120, n);
  const retro = await edition('GoldenEye 007','Nintendo 64',local(2001,5,10,10),Date.UTC(2023,0,27),'GoldenEye 007 Remastered');
  const brawl = await edition('Super Smash Bros. Melee','GameCube',local(2003,2,1,10),null);
  const old = await edition('God of War','PlayStation 2',local(2006,3,2,10),Date.UTC(2018,3,20));
  const modern = await edition('God of War','PlayStation 4',local(2019,5,1,10),Date.UTC(2005,2,22));
  const tm = (await h.get('/showcase')).time_machine;
  const date = id => tm.games.find(g => g.game_id===id)?.released;
  assert.equal(date(retro),'1997-08-25');
  assert.equal(date(brawl),'2001-12-03');
  assert.equal(date(old),'2005-03-22');
  assert.equal(date(modern),'2018-04-20');
  assert.equal(tm.games.find(g => g.game_id===retro).first_day,'2001-05-10');
});

test('a later remaster alone cannot supply a launch date or crowd out a known release', async () => {
  for (let n=1;n<=12;n++) await tracked('Orbit '+n, 120, n);
  const game = await edition('Private Moon','PlayStation 2',local(2005,4,1,10),Date.UTC(2022,9,11),'Private Moon Remastered');
  const tm = timeMachine(h.db, {limit:12});
  assert.equal(tm.games.length,12);
  assert.ok(!tm.games.some(g=>g.game_id===game));
});

test('a combined library uses the first copy even when a later edition has more hours', async () => {
  for (let n=1;n<=12;n++) await tracked('Orbit '+n, 120, n);
  const original = await edition('God of War','PlayStation 2',local(2006,3,2,10),null);
  const reboot = await edition('God of War','PlayStation 4',local(2019,5,1,10),Date.UTC(2018,3,20));
  await logSession(h,reboot,local(2020,5,1,10),300);
  await h.post('/games/'+reboot+'/merge',{source_ids:[original]});
  const show = await h.get('/showcase');
  const record = show.time_machine.games.find(g => g.game_id === reboot);
  assert.equal(record.released,'2005-03-22');
  assert.equal(record.first_day,'2006-03-02');
  assert.equal(record.minutes,770);
});

test('conflicting copies first played on the same day cannot invent a winner', async () => {
  for (let n=1;n<=12;n++) await tracked('Orbit '+n, 120, n);
  const original = await edition('God of War','PlayStation 2',local(2019,5,1,10),null);
  const reboot = await edition('God of War','PlayStation 4',local(2019,5,1,16),Date.UTC(2018,3,20));
  await h.post('/games/'+reboot+'/merge',{source_ids:[original]});
  const tm = timeMachine(h.db,{limit:12});
  assert.ok(!tm.games.some(g=>g.game_id === reboot));
  assert.equal(tm.games.length,12);
});

test('the 600-game limit applies after rejecting higher-ranked copies with bad dates', () => {
  const db = h.db;
  db.exec(`
    WITH RECURSIVE ids(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM ids WHERE i<1201)
    INSERT INTO games(id,title,norm_title,created_at,updated_at)
      SELECT i,'Orbit '||i,'orbit '||i,1,1 FROM ids;
    INSERT INTO entries(id,game_id,platform,ext_id,title,first_seen_at,playtime_min)
      SELECT id,id,'manual','g'||id,title,1,1500-id FROM games;
    INSERT INTO sessions(id,entry_id,source,minutes,started_at,ended_at,created_at)
      SELECT id,id,'manual',playtime_min,1735689600000,1735689600000+60000*playtime_min,1 FROM entries;
    INSERT INTO play_days(session_id,entry_id,game_id,platform,day,minutes)
      SELECT id,id,id,'manual','2025-01-01',playtime_min FROM entries;
    INSERT INTO game_meta(game_id,igdb_id,matched_by,name,release_date,fetched_at)
      SELECT id,id,'title',title,CASE WHEN id<=600 THEN 9000000000000000 ELSE 978307200000 END,1 FROM games;
  `);
  const tm = timeMachine(db);
  assert.equal(tm.games.length,600);
  assert.equal(tm.games[0].game_id,601);
  assert.equal(tm.games.at(-1).game_id,1200);
  assert.equal(tm.late,600);
});
