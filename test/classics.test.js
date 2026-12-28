import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as engine from '../src/embedded.js';
import { openDb } from '../src/db.js';

function library(t) {
  const dir = mkdtempSync(join(tmpdir(), 'vestigo-memories-'));
  const dbFile = join(dir, 'memory.db');
  engine.start({dbFile, scheduler: false, platforms: []});
  const db = openDb(dbFile);
  t.after(() => { db.close(); engine.stop(); rmSync(dir, {recursive: true, force: true}); });
  return db;
}

async function call(path, body, status = 200) {
  const response = await engine.handle({
    method: body ? 'POST' : 'GET', url: '/api/v1' + path,
    headers: { host: 'local', 'content-type': 'application/json' },
    body: body ? Buffer.from(JSON.stringify(body)).toString('base64') : null
  });
  const result = JSON.parse(Buffer.from(response.body).toString() || 'null');
  assert.equal(response.status, status, JSON.stringify(result).slice(0, 210));
  return result;
}

const list = async () => (await call('/librarian/classics')).items;
const path = '/playthroughs/bulk';
const mario = {title: 'Super Mario 64', platform: 'n64', year: 1996, status: 'beaten'};
const prime = {title: 'Metroid Prime', platform: 'gamecube', year: 2004, minutes: 780};

test('Librarian suggests absent classics, supports a launch-year win without made-up hours, and undoes the batch', async t => {
  const db = library(t);
  const before = await list();
  assert.ok(before.length >= 290);
  const {systems,igdb} = await call('/librarian/classics');
  assert.equal(igdb,false);
  assert.equal(systems.length,88);
  for (const {key,label,start} of systems) {
    assert.ok(label && Number.isInteger(start),key);
    const shelf = before.filter(g => g.platform === key);
    assert.ok(shelf.length > 0,key);
    for (const g of shelf) assert.ok(g.year >= start, g.title + ' on ' + key + ' ' + g.year + ' vs ' + start);
  }
  assert.equal(before.filter(g => g.platform === 'n64').length,26);
  assert.equal(before.filter(g => g.platform === 'gamecube').length,24);
  for (const key of ['ps1','ps2','ps3']) assert.ok(before.filter(g => g.platform === key).length >= 10);
  assert.equal(before.find(g => g.title === mario.title).year, 1996);
  const body = { remember: true, rows: [mario, prime] };
  const preview = await call(path + '?dry_run=true', body);
  assert.equal(preview.effect.total.after - preview.effect.total.before, 780);
  assert.deepEqual(await list(), before);
  const result = await call(path, body);
  const game = db.prepare('SELECT status, beaten_on FROM games WHERE title = ?').get(mario.title);
  assert.equal(game.status, 'beaten');
  assert.equal(game.beaten_on, '1996');
  assert.equal(db.prepare('SELECT playtime_min FROM entries WHERE platform = ?').get('n64').playtime_min, 0);
  assert.equal((await list()).length, before.length - 2);
  await call(path, body, 409);
  await call('/changes/' + result.change.id + '/undo', {});
  assert.deepEqual(await list(), before);
  assert.equal(db.prepare('SELECT count(*) n FROM games').get().n, 0);
});

test('a sync, alternate spelling, repeated title or impossible year cannot silently add hours', async t => {
  const db = library(t);
  const body = {remember: true, rows: [prime, mario]};
  await call(path, {remember: true, rows: [prime, prime]}, 409);
  await call(path, {remember: true, rows: [{...mario, year: 1995}]}, 400);
  await call(path + '?dry_run=true', body);
  await call('/games', {title: 'Mario 64 (N64)', merge: false});
  await call(path, body, 409);
  assert.equal(db.prepare('SELECT count(*) n FROM games').get().n, 1);
  assert.ok(!(await list()).some(g => g.title === mario.title));
  assert.ok((await list()).some(g => g.title === prime.title));
  const free = {title: 'A game off the list', platform: 'gamecube'};
  await call(path, {rows: [free]});
  assert.equal(db.prepare('SELECT count(*) n FROM games').get().n, 2);
});

test('RetroAchievements highlights only matching platforms and never supplies personal dates or minutes', async () => {
  const { retroClues, memoryRows } = await import('../public/memories.js');
  const games = [mario, prime].map(g => ({...g, aliases:[]}));
  const clues = retroClues({Results:[
    {Title:'Super Mario 64', ConsoleName:'Nintendo DS', NumAwarded:40},
    {Title:'Super Mario 64', ConsoleName:'Nintendo 64', NumAwarded:2, MostRecentAwardedDate:'2026-01-01'},
    {Title:'Metroid Prime', ConsoleName:'GameCube', HighestAwardKind:'beaten-hardcore'},
    {Title:'~Hack~ Metroid Prime', ConsoleName:'GameCube', NumAwarded:20}
  ]}, games);
  assert.equal(clues.size, 2);
  assert.equal(clues.get('Super Mario 64'), 'RetroAchievements progress');
  assert.equal(clues.get('Metroid Prime'), 'Beaten on RetroAchievements');
  assert.throws(() => retroClues({wrong:[]}, games));
  const picks = new Map([[mario.title, {game:games[0], status:'beaten', year:'1996', hours:''}]]);
  // (the year I gave dates my finish unless I say I am not sure: finish '')
  assert.deepEqual(memoryRows(picks), [{...mario, status_year:1996, minutes:null}]);
  picks.get(mario.title).finish = '';
  assert.deepEqual(memoryRows(picks), [{...mario, status_year:null, minutes:null}]);
  picks.get(mario.title).hours = '-1';
  assert.throws(() => memoryRows(picks));
});

test('Remember uses series release identity and preserves editions after save and undo',async t => {
  const db = library(t);
  for (const [title,a,b] of [['God of War','ps2','ps4'],['Demon’s Souls','ps3','ps5']]) {
    const candidates = (await list()).filter(g => g.title === title);
    const rows = [a,b].map(platform => ({title,platform,year:candidates.find(g => g.platform === platform).year}));
    const both = await call(path,{remember:true,rows});
    assert.equal(db.prepare('SELECT COUNT(DISTINCT norm_title) n FROM games').get().n,2);
    assert.equal((await list()).filter(g => g.title === title).length,0);
    assert.equal((await call('/duplicates')).counts.suggestions,0);
    await call('/changes/' + both.change.id + '/undo',{});
    const first = await call(path,{rows:[rows[0]]});
    assert.deepEqual((await list()).filter(g => g.title === title).map(g => g.platform),[b]);
    await call('/changes/' + first.change.id + '/undo',{});
  }
  await call('/games',{title:'God of War',merge:false});
  const unsure=(await list()).filter(g=>g.title==='God of War');
  assert.deepEqual(unsure.map(g=>g.platform).sort(),['ps2','ps4']);
  assert.ok(unsure.every(g=>g.possible?.length===1));
});

test('RetroAchievements matches two-name consoles and titles with the article at the end', async () => {
  const { retroClues } = await import('../public/memories.js');
  const games = [
    { title: 'The Legend of Zelda: Ocarina of Time', platform: 'n64', aliases: ['Ocarina of Time'] },
    { title: 'Super Metroid', platform: 'snes', aliases: [] },
    { title: 'The Legend of Zelda', platform: 'nes', aliases: [] },
  ];
  const labels = { n64: 'Nintendo 64', snes: 'SNES', nes: 'NES' };
  const clues = retroClues({ Results: [
    { Title: 'Legend of Zelda, The: Ocarina of Time', ConsoleName: 'Nintendo 64', NumAwarded: 3 },
    { Title: 'Super Metroid', ConsoleName: 'SNES/Super Famicom', HighestAwardKind: 'mastered' },
    { Title: '~Hack~ Legend of Zelda, The', ConsoleName: 'NES/Famicom', NumAwarded: 9 },
    { Title: 'Legend of Zelda, The [Subset - Bonus]', ConsoleName: 'NES/Famicom', NumAwarded: 9 },
  ] }, games, labels);
  assert.deepEqual([...clues], [
    ['n64:The Legend of Zelda: Ocarina of Time', 'RetroAchievements progress'],
    ['snes:Super Metroid', 'Beaten on RetroAchievements'],
  ]);
});

test('RetroAchievements matches distinct scripts, ignores empty names and withholds ambiguous badges', async () => {
  const {retroClues} = await import('../public/memories.js');
  const games = [
    {platform:'ps2', title:'勇者', aliases:['Hero', 'Shared', '勇者']},
    {platform:'ps2', title:'大冒険', aliases:['Shared', '']},
    {platform:'ps1', title:'Hero', aliases:[]},
    {platform:'gb', title:'Pokémon Red', aliases:[]},
    {platform:'ps2', title:'ガ', aliases:[]},
  ];
  const labels = {ps2:'PlayStation 2', ps1:'PlayStation', gb:'Game Boy'};
  const read = (Title, ConsoleName = 'PlayStation 2', list = games) =>
    [...retroClues([{Title, ConsoleName, HighestAwardKind:'mastered'}],list,labels).keys()];
  assert.deepEqual(read('勇者'),['ps2:勇者']);
  assert.deepEqual(read('Hero'),['ps2:勇者']);
  assert.deepEqual(read('Hero','PlayStation'),['ps1:Hero']);
  assert.deepEqual(read('Pokemon Red','Game Boy'),['gb:Pokémon Red']);
  assert.deepEqual(read('カ'),[]);
  for (const title of ['別作品', '', '   ', '!!!', 'Shared']) {
    assert.deepEqual(read(title),[]);
    assert.deepEqual(read(title,'PlayStation 2',games.slice().reverse()),[]);
  }
});
