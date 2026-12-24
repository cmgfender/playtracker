import {test} from 'node:test';
import assert from 'node:assert/strict';
import {startApp, buildZip} from './suite/helpers/import-export-harness.js';

const preview={dry_run:'true'};
const file='title,platform,minutes\nLighthouse,Switch,125';
const games=h=>h.db.prepare('SELECT title,playtime_min FROM entries ORDER BY id').all().map(x=>[x.title,x.playtime_min]);
async function library(t){
  const h=await startApp();
  t.after(()=>h.close());
  return h;
}
const cases=[
  ['spreadsheet','/import',file],
  ['JSON','/import',{games:[{title:'Lighthouse',minutes:125}]}],
  ['Yamtrack','/import/yamtrack','media_type,media_id,title,progress\ngame,1,Lighthouse,2:05'],
  ['TrueAchievements','/import/trueachievements',{source:'trueachievements',games:[{title:'Lighthouse',platform:'Xbox 360',minutes:125,achievements_won:1}]}],
  ['GameTrack','/import/gametrack',buildZip({'games.csv':'uuid,title,hours_played\nA,Lighthouse,2\n'})],
];
for (const [name,route,body] of cases){
  test('Review the same library and file • '+name,async t=>{
    const h=await library(t);
    const send=query=>h.post(route,body,{query});
    const p=await h.ok(send(preview));
    assert.deepEqual(games(h),[]);
    const id=await h.ok(h.post('/games',{title:'Another game',merge:false}));
    const early=await send({if_preview:p.preview_id || 'missing'});
    assert.equal(early.status,412,early.text.slice(0,180));
    assert.match(early.data.error,/preview/i);
    assert.deepEqual(games(h),[['Another game',0]]);
    assert.ok(h.db.prepare('SELECT 1 FROM games WHERE id=?').get(id.id));
    const next=await h.ok(send(preview));
    assert.ok(next.preview_id);
    assert.notEqual(p.preview_id,next.preview_id);
    const done=await h.ok(send({if_preview:next.preview_id}));
    assert.equal(done.dry_run,undefined);
    assert.equal(games(h).length,2);
    assert.equal((await send({if_preview:next.preview_id})).status,412);
    assert.equal(games(h).length,2);
  });
}
test('A file with the same title count but different hours cannot use the old approval',async t=>{
  const h=await library(t);
  const p=await h.ok(h.importCsv(file,preview));
  const r=await h.importCsv(file.replace('125','999'),{if_preview:p.preview_id || 'missing'});
  assert.equal(r.status,412);
  assert.deepEqual(games(h),[]);
  const blank=await h.importCsv(file,{if_preview:''});
  assert.equal(blank.status,412);
  assert.deepEqual(games(h),[]);
});
test('An edit while the safety copy runs cannot slip past confirmation',async t=>{
  const h=await library(t);
  const p=await h.ok(h.importCsv(file,preview));
  const saves=t.mock.method(h.inst.app.backups,'beforeImport',async()=>{
    await h.ok(h.post('/games',{title:'Other window',merge:false}));
    return {name:'fixture.db'};
  });
  const result=await h.importCsv(file,{if_preview:p.preview_id || 'missing'});
  assert.equal(saves.mock.calls.length,1);
  assert.equal(result.status,412);
  assert.deepEqual(games(h),[['Other window',0]]);
  assert.deepEqual(h.db.prepare('SELECT title FROM games').all().map(r=>r.title),['Other window']);
});
test('Two tabs can preview, read and cancel independently until someone commits',async t=>{
  const h=await library(t);
  const second=file.replace('Lighthouse','Island');
  const a=await h.ok(h.importCsv(file,preview));
  const b=await h.ok(h.importCsv(second,preview));
  await h.ok(h.get('/games'));
  await h.ok(h.importCsv(file,{if_preview:a.preview_id}));
  assert.deepEqual(games(h),[['Lighthouse',125]]);
  const late=await h.importCsv(second,{if_preview:b.preview_id || 'missing'});
  assert.equal(late.status,412);
  assert.deepEqual(games(h),[['Lighthouse',125]]);
});
test('Two simultaneous confirms can only commit one preview',async t=>{
  const h=await library(t);
  const p=await h.ok(h.importCsv(file,preview));
  const send=()=>h.importCsv(file,{if_preview:p.preview_id || 'missing'});
  const results=await Promise.all([send(),send()]);
  assert.deepEqual(results.map(r=>r.status).sort(),[200,412]);
  assert.deepEqual(games(h),[['Lighthouse',125]]);
});
test('Invalid spreadsheet structure is reported before any backup or write',async t=>{
  const h=await library(t);
  const saves=t.mock.method(h.inst.app.backups,'beforeImport');
  for(const csv of ['title,hours\nGood,2\nLake,1,5','title,hours,notes\nLake,4,"unclosed\nIsland,5,lost','title,hours,hours\nLake,4,9']){
    for(const query of [preview,{}]){
      const r=await h.importCsv(csv,query);
      assert.equal(r.status,400);
      assert.match(r.data.error,/CSV line \d+/);
    }
  }
  assert.equal(saves.mock.calls.length,0);
  assert.deepEqual(games(h),[]);
  await h.ok(h.importCsv(file));
  assert.deepEqual(games(h),[['Lighthouse',125]]);
});

test('A review that expired while I was away never rotates a recovery copy',async t=>{
  const h=await library(t);
  const saves=t.mock.method(h.inst.app.backups,'beforeImport',async()=>({name:'unused.db'}));
  let now = new Date(2026, 3, 17, 12).getTime();
  t.mock.method(Date,'now',()=>now);
  const p=await h.ok(h.importCsv(file,preview));
  now+=16*60_000;
  const expired=await h.importCsv(file,{if_preview:p.preview_id});
  assert.equal(expired.status,412);
  assert.equal(saves.mock.calls.length,0);
  assert.deepEqual(games(h),[]);
  const fresh=await h.ok(h.importCsv(file,preview));
  await h.ok(h.importCsv(file,{if_preview:fresh.preview_id}));
  assert.equal(saves.mock.calls.length,1);
  assert.deepEqual(games(h),[['Lighthouse',125]]);
});
test('A large library with overlap, excluded copies and notes keeps the same totals on reimport',async t=>{
  const h=await library(t);
  const game=i=>({title:'Shelf #'+i,platform:'PC',minutes:125,excluded:i%5===0});
  const seed={games:Array.from({length:2000},(_,i)=>({...game(i),notes:'Remember '+i}))};
  const addition={games:Array.from({length:1000},(_,i)=>({...game(i+1500),notes:'Second file'}))};
  const tally=n=>({games:n,minutes:n*100,excluded_minutes:n*25});
  await h.ok(h.importJson(seed));
  for (const count of [2000,2500]){
    const p=await h.ok(h.importJson(addition,preview));
    assert.deepEqual(p.library,{before:tally(count),after:tally(2500)});
    assert.equal(games(h).length,count);
    const done=await h.ok(h.importJson(addition,{if_preview:p.preview_id}));
    assert.deepEqual(done.library,p.library);
    const life=await h.lifetime();
    assert.deepEqual([life.games,life.total_minutes,life.excluded_minutes],[2500,250000,62500]);
    assert.equal(h.db.prepare("SELECT COUNT(*) n FROM games WHERE notes LIKE 'Remember %'").get().n,2000);
  }
});

// the server's own work between the preview and the click: game details, covers, achievements
const background=h=>{
  h.db.prepare("INSERT INTO game_meta(game_id,igdb_id,matched_by,locked,fetched_at,tries,summary) SELECT id,900000+id,'title',0,1,0,'x' FROM games WHERE true ON CONFLICT(game_id) DO UPDATE SET fetched_at=fetched_at+1").run();
  h.db.prepare("UPDATE games SET cover_url='https://images.example/a.jpg' WHERE cover_url IS NULL").run();
};
for(const [name,route,body] of cases){
  test('Details that arrive in the background do not expire a preview • '+name,async t=>{
    const h=await library(t);
    await h.ok(h.post('/games',{title:'Here before',merge:false}));
    const send=query=>h.post(route,body,{query});
    const p=await h.ok(send(preview));
    background(h);
    const saves=t.mock.method(h.inst.app.backups,'beforeImport',async()=>{ background(h); return {name:'fixture.db'}; });
    const done=await h.ok(send({if_preview:p.preview_id}));
    assert.deepEqual(done.library,p.library);
    assert.equal(saves.mock.calls.length,1);
    assert.equal(games(h).length,2);
    assert.equal((await send({if_preview:p.preview_id})).status,412,'one preview, one import');
  });
}
test('A change to the hours or games still expires a preview, before a safety copy is made',async t=>{
  const h=await library(t);
  await h.ok(h.importCsv(file));
  const more=file.replace('125','300');
  const saves=t.mock.method(h.inst.app.backups,'beforeImport');
  const entry=h.db.prepare('SELECT id FROM entries').get().id;
  for(const change of [
    ()=>h.db.prepare('UPDATE entries SET playtime_min=200,baseline_min=200 WHERE id=?').run(entry),
    ()=>h.db.prepare('UPDATE entries SET excluded=1 WHERE id=?').run(entry),
    ()=>h.ok(h.post('/games',{title:'Island',merge:false})),
  ]){
    const p=await h.ok(h.importCsv(more,preview));
    await change();
    const before=games(h);
    assert.equal((await h.importCsv(more,{if_preview:p.preview_id})).status,412);
    assert.deepEqual(games(h),before);
  }
  assert.equal(saves.mock.calls.length,0);
});

for (const format of ['csv', 'json']) {
  for (const action of ['replace', 'relabel', 'move']) {
    for (const when of ['before confirmation', 'during backup']) {
      test(format + ' • ' + action + ' a copy ' + when + ' without changing totals', async t => {
        const h = await library(t);
        const title = 'GoldenEye 007';
        const original = await h.ok(h.post('/games', { title, played_on: 'N64' }));
        const id = original.entries[0].id;
        const other = action === 'move' && await h.ok(h.post('/games', { title: 'Other game' }));
        const send = query => format === 'csv'
          ? h.importCsv('title,minutes,notes\nGoldenEye 007,120,My N64 play', query)
          : h.importJson({ games: [{ title, minutes: 120, notes: 'My N64 play' }] }, query);
        const review = await h.ok(send(preview));
        const change = async () => {
          if (action === 'replace') {
            await h.ok(h.del('/games/' + original.id));
            const next = await h.ok(h.post('/games', { title, played_on: 'Xbox' }));
            assert.equal(next.id, original.id, 'the old number was reused');
          } else if (action === 'relabel') {
            await h.ok(h.patch('/entries/' + id, { played_on: 'Xbox' }));
          } else {
            h.db.prepare('UPDATE entries SET game_id=CASE game_id WHEN ? THEN ? ELSE ? END')
              .run(original.id, other.id, original.id);
          }
        };
        if (when === 'before confirmation') await change();
        const saves = t.mock.method(h.inst.app.backups, 'beforeImport', async () => {
          if (when === 'during backup') await change();
          return { name: 'fixture.db' };
        });
        const result = await send({ if_preview: review.preview_id });
        assert.equal(result.status, 412);
        assert.equal(saves.mock.calls.length, when === 'before confirmation' ? 0 : 1);
        assert.equal((await h.lifetime()).total_minutes, 0);
        assert.equal(h.db.prepare('SELECT COUNT(*) n FROM games WHERE notes=?').get('My N64 play').n, 0);
        assert.equal((await send({ if_preview: review.preview_id })).status, 412);
        saves.mock.restore();
        const fresh = await h.ok(send(preview));
        await h.ok(send({ if_preview: fresh.preview_id }));
        assert.equal((await h.lifetime()).total_minutes, 120);
      });
    }
  }
}

for (const [name, route, body] of cases) {
  test('A change of account name needs another preview • ' + name, async t => {
    const h = await library(t);
    h.db.prepare('INSERT INTO accounts (platform,name,created_at) VALUES (?,?,?)').run('steam','Player one',1);
    const send = query => h.post(route, body, { query });
    const review = await h.ok(send(preview));
    h.db.prepare('UPDATE accounts SET name=?').run('Player two');
    assert.equal((await send({ if_preview: review.preview_id })).status, 412);
    assert.deepEqual(games(h), []);
  });
}

test('Another preview, an interrupted safety copy and background details leave a review usable', async t => {
  const h = await library(t);
  await h.ok(h.post('/games', { title: 'Here before' }));
  const review = await h.ok(h.importCsv(file, preview));
  await h.ok(h.importCsv(file.replace('Lighthouse','Other'), preview));
  const send = () => h.importCsv(file, { if_preview: review.preview_id });
  const rejected = t.mock.method(h.inst.app.backups, 'beforeImport', async () => { throw new Error('disk full'); });
  assert.equal((await send()).status, 409);
  assert.deepEqual(games(h), [['Here before',0]]);
  rejected.mock.restore();
  background(h);
  h.db.exec('UPDATE entries SET ach_total=5, last_synced_at=7');
  await h.ok(send());
  assert.equal((await send()).status, 412);
  assert.equal((await h.lifetime()).total_minutes, 125);
});
