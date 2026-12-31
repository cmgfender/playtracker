import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { Settings } from '../src/services/settings.js';
import { importRows, exportChunks } from '../src/services/importer.js';
import { secretTrophies } from '../src/services/secret-trophies.js';
import { storeAchievements } from '../src/services/achievements.js';

function library(t) {
  const db = openDb(':memory:');
  t.after(() => db.close());
  return {
    db,
    load: (rows, ownExport = true) => importRows(db, rows, { settings: new Settings(db).all(), ownExport }),
    file: () => JSON.parse([...exportChunks(db)].join('')).games,
    has: id => secretTrophies(db).found.some(x => x.id === id),
  };
}

function seed(t) {
  const h = library(t);
  h.load(['Oak', 'Birch', 'Pine'].map(title => ({title, platform:'xbox', playtime_minutes:90})));
  for (const {id} of h.db.prepare('SELECT id FROM entries').all()) {
    storeAchievements(h.db, id, [
      { id:'a', name:'At the lake', description:'Catch a fish.', unlocked:true, unlocked_at:Date.UTC(2024,5,id,12) },
      { id:'b', name:'Still going', hidden:true, group:'chapter', unlocked:false, progress:{ current:id, target:50 } },
    ]);
  }
  return h;
}

const counts = h => h.db.prepare('SELECT current, target FROM achievement_progress ORDER BY entry_id').all().map(p => [p.current,p.target]);

test('a secret trophy earned through descriptions survives a JSON transfer', t => {
  const a = seed(t);
  assert.ok(a.has('xFishing'));
  const b = library(t);
  b.load(a.file());
  assert.ok(b.has('xFishing'));
  assert.equal(b.db.prepare('SELECT SUM(playtime_min) m FROM entries').get().m,270);
});

test('locked achievements keep their hidden flag, group and progress on the right copy', t => {
  const a = seed(t), b = library(t);
  const file = a.file();
  b.load(file);
  b.load(file);
  const locked = b.db.prepare('SELECT hidden,group_id FROM achievements WHERE unlocked=0').all();
  assert.equal(locked.length,3);
  assert.ok(locked.every(x => x.hidden === 1 && x.group_id === 'chapter'));
  const byTitle = h => h.db.prepare('SELECT e.title,p.current,p.target FROM achievement_progress p JOIN entries e ON e.id=p.entry_id ORDER BY e.title').all();
  assert.deepEqual(byTitle(b),byTitle(a));
  assert.equal(b.db.prepare('SELECT COUNT(*) n FROM achievements').get().n,6);
  const c = library(t);
  c.load(b.file());
  assert.deepEqual(byTitle(c),byTitle(a));
});

test('a replay cannot reduce progress or bring it back after an unlock', t => {
  const h = library(t);
  const file = seed(t).file().slice(0,1);
  const locked = file[0].achievements.find(a => !a.unlocked);
  locked.progress = {current:12,target:50};
  h.load(file);
  assert.deepEqual(counts(h),[[12,50]]);
  h.load([{...file[0], achievements:[{...locked, progress:{current:2,target:50}}]}]);
  assert.deepEqual(counts(h),[[12,50]]);
  h.load([{...file[0], achievements:[{...locked, unlocked:true}]}]);
  h.load(file);
  assert.deepEqual(counts(h),[]);
});

test('an updated file adds progress, but a new target or missing count cannot replace the current goal', t => {
  const h = library(t);
  const load = progress => h.load([{ title:'North', platform:'xbox', achievements:[{ id:'n', name:'Northbound', progress }] }]);
  load({current:2,target:10});
  load({current:7,target:10});
  load({current:9,target:100});
  load(null);
  assert.deepEqual(counts(h),[[7,10]]);
});

test('an imported unlock can never be relocked by a progress file', t => {
  const h = library(t);
  const data = {title:'Night', platform:'xbox', achievements:[{id:'one', unlocked:true}]};
  h.load([data]);
  h.load([{...data, achievements:[{id:'one', unlocked:false, progress:{current:9,target:15}}]}]);
  assert.deepEqual(counts(h),[]);
  assert.equal(h.db.prepare('SELECT unlocked FROM achievements').get().unlocked,1);
});

test('a platform refresh retires counters for removed achievements without touching other lists', t => {
  const h = seed(t);
  const one = h.db.prepare('SELECT id FROM entries ORDER BY id').get().id;
  storeAchievements(h.db, one, [{id:'a', unlocked:true}],{complete:true});
  assert.deepEqual(counts(h),[[2,50],[3,50]]);
});

test('a provider replacing the imported ID owns the new counter and retires the old one', t => {
  const h = library(t);
  const row = {title:'River', platform:'xbox', achievements:[{id:'from-file', name:'The shore', progress:{current:6,target:10}}]};
  h.load([row]);
  assert.deepEqual(counts(h),[[6,10]]);
  const entry = h.db.prepare('SELECT id FROM entries').get().id;
  storeAchievements(h.db, entry, [{id:'live', name:'The shore', progress:{current:3,target:10}}]);
  h.load([row]);
  assert.deepEqual(counts(h),[[3,10]]);
  assert.equal(h.db.prepare('SELECT ach_id FROM achievement_progress').get().ach_id,'live');
});

test('an older file cannot change progress supplied by the platform', t => {
  const h = seed(t);
  const file = h.file();
  for (const r of file) r.achievements.find(x => !x.unlocked).progress = {current:49,target:50};
  h.load(file);
  assert.deepEqual(counts(h),[[1,50],[2,50],[3,50]]);
});

test('invalid, finished and missing progress counts stay out', t => {
  const h = library(t);
  const invalid = [null, {}, {current:0,target:20}, {current:5,target:5}, {current:6,target:5}, {current:-1,target:20}, {current:1,target:1e15}, {current:true,target:10}, {current:[1],target:10}, {current:1.6,target:10}];
  h.load([{title:'Dawn', platform:'xbox', achievements:invalid.map((progress, i) => ({id:String(i),progress}))}]);
  assert.deepEqual(counts(h),[]);
});

test('a locked row written as text is never credited as an unlock', t => {
  const h = library(t);
  const items = [false, 0, '0', 'false'].map((unlocked,i) => ({id:String(i), unlocked, progress:{current:2,target:10}}));
  h.load([{title:'North', platform:'steam', achievements:items}]);
  assert.equal(h.db.prepare('SELECT SUM(unlocked) n FROM achievements').get().n,0);
  assert.equal(counts(h).length,4);
});

test('a third-party file cannot invent a progress reading', t => {
  const h = library(t);
  h.load([{title:'North', platform:'xbox', achievements:[{id:'ice', progress:{current:1,target:5}}]}], false);
  assert.deepEqual(counts(h),[]);
});

test('partial refresh leaves progress from other pages of this entry intact', t => {
  const h = seed(t);
  const entry = h.db.prepare('SELECT id FROM entries ORDER BY id').get().id;
  storeAchievements(h.db, entry, [{id:'a', unlocked:true}], {complete:false});
  assert.deepEqual(counts(h),[[1,50],[2,50],[3,50]]);
});
