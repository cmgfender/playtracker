import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installFetchGuard, startApp } from './helpers/ui-e2e-harness.js';

async function setup(t) {
  const guard = installFetchGuard();
  t.after(() => { guard.restore(); assert.deepEqual(guard.external, []); });
  const app = async runtime => {
    const s = await startApp({runtime});
    t.after(() => s.close());
    const post = (path,body) => s.ok(path,{method:'POST',body});
    const patch = (path,body) => s.ok(path,{method:'PATCH',body});
    const list = async () => (await s.ok('/games?hidden=all')).items;
    return {...s,post,patch,list};
  };
  return [await app('ios'), await app('server')];
}
function snapshot(s) {
  return s.db.prepare(`SELECT g.title, g.status, g.notes, g.hidden, g.merge_locked, GROUP_CONCAT(e.platform) systems,
    COUNT(e.id) copies, SUM(e.playtime_min) minutes FROM games g JOIN entries e ON e.game_id=g.id
    GROUP BY g.id ORDER BY g.title, g.notes, minutes`).all().map(r => ({...r, systems:r.systems.split(',').sort()}));
}

for (const format of ['json','csv']) test(format + ' • distinct releases and a multi-system game survive preview, import and reimport', async t => {
  const [src,dest] = await setup(t);
  const add = (title, played_on, minutes, status = 'beaten') => src.post('/games', {
    title, played_on, status, merge:false, history:{minutes},
  });
  await add('God of War','PS2',120);
  await add('God of War','PlayStation 4',165,format === 'json' ? 'playing' : 'completed');
  const a = await add('Reissue','PC',70);
  await src.patch('/games/' + a.id,{notes:'Original'});
  await src.post('/games/' + a.id + '/playthroughs',{platform:'n64',minutes:33});
  const b = await add('Reissue','PC',70);
  await src.patch('/games/' + b.id,{notes:'Remake',hidden:true});
  src.db.prepare('UPDATE games SET merge_locked=1 WHERE id=?').run(b.id);
  const h = await add('Private memory','GameCube',5);
  await src.patch('/games/' + h.id,{hidden:true});
  const before = snapshot(src);
  assert.equal(before.length,5);
  const exported = await src.ok('/export?format=' + format);
  if (format === 'json') {
    const rows = exported.games.filter(g => g.title === 'Reissue');
    assert.equal(new Set(rows.map(r => r.vestigo_group)).size,2);
    assert.equal(exported.games.find(g => g.title === 'Private memory').vestigo_group,undefined);
  }
  await dest.post('/import?dry_run=true',exported);
  assert.deepEqual(snapshot(dest),[]);
  await dest.post('/import',exported);
  assert.deepEqual(snapshot(dest),before);
  if (format === 'json') exported.games.reverse();
  await dest.post('/import',exported);
  assert.deepEqual(snapshot(dest),before);
  assert.equal((await dest.ok('/games')).total,3);
});

test('Manual editions with no dates stay separate, existing preferences survive, numbers never address database IDs', async t => {
  const [src,dest] = await setup(t);
  for (const notes of ['1998','2022']) {
    const g = await src.post('/games',{title:'Same name',merge:false});
    await src.patch('/games/' + g.id,{notes});
  }
  const file = await src.ok('/export');
  const existing = await dest.post('/games',{title:'Unrelated'});
  assert.ok(file.games.some(g => g.vestigo_group === existing.id));
  await dest.post('/import',file);
  const editions = (await dest.list()).filter(g => g.title === 'Same name');
  assert.deepEqual(editions.map(g => g.notes).sort(),['1998','2022']);
  await dest.patch('/games/' + editions[0].id,{hidden:true});
  await dest.post('/import',file);
  assert.equal((await dest.list()).length,3);
  assert.equal((await dest.ok('/games?hidden=only')).items[0].id,editions[0].id);
  assert.equal((await dest.list()).find(g => g.id === existing.id).notes,null);
});
