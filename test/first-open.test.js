import {test} from 'node:test';
import assert from 'node:assert/strict';
import {startApp, invariantViolations} from './suite/helpers/ui-e2e-harness.js';

for (const runtime of ['server','ios']) {
  test(runtime+' • search finds the original before a full page of sequels',async t=>{
    const s=await startApp({runtime});
    t.after(()=>s.close());
    const titles=['Halo Wars','Halo Reach','Halo 2','Halo 3','Halo 4','Halo Infinite','Halo 5','Halo','Final Fantasy VII Remake','Final Fantasy VII','Star Wars','Pokémon Gold','Pokémon Gold Edition','100% Orange Juice'];
    for(const title of titles) await s.ok('/games',{method:'POST',body:{title,merge:false}});
    const results=async (q,sort='match',offset=0) => (await s.ok('/games?'+new URLSearchParams({q,sort,limit:6,offset}))).items.map(g=>g.title);
    const recent=await results('Halo','recent');
    assert.ok(!recent.includes('Halo'));
    const first=await results('Halo');
    assert.equal(first[0],'Halo');
    const all=[...first,...await results('Halo','match',6)];
    assert.equal(all.length,8);
    assert.equal(new Set(all).size,8);
    assert.equal((await results('final fantasy 7'))[0],'Final Fantasy VII');
    assert.equal((await results('Pokemon Gold'))[0],'Pokémon Gold');
    assert.equal((await results('Pokémon Gold Edition'))[0],'Pokémon Gold Edition');
    assert.deepEqual(await results('%'),['100% Orange Juice']);
    assert.deepEqual(await results('Halo','recent'),recent);
    assert.equal((await results('Halo','title'))[0],'Halo');
  });
}


for (const runtime of ['server','ios']) {
  test(runtime+' • excluding one of three copies changes only its hours and Undo restores them',async t=>{
    const s=await startApp({runtime});
    t.after(()=>s.close());
    const post=body=>({method:'POST',body});
    const games=['steam','xbox','psn'].map(platform=>({platform,title:'Hades',playtime_minutes:5670}));
    await s.ok('/import',post({games}));
    const pairs=async()=> (await s.ok('/duplicates')).double_counted;
    const initial=await pairs();
    assert.equal(initial.length,3);
    assert.ok(initial.every(x=>x.game.minutes===17010));
    const a=initial[0];
    const shortcut=await s.api('/entries/'+a.suggest_exclude,{
      method:'PATCH',body:{excluded:true,review:{key:a.key,version:a.version}}
    });
    assert.equal(shortcut.status,409,'two imports need explicit comparison');
    const {action}= (await s.ok('/librarian')).issues.find(x=>x.action?.suggestion===a.key);
    const actions=[action];
    const preview=await s.ok('/librarian/apply?dry_run=true',post({actions}));
    assert.equal((await s.ok('/games')).total_minutes,17010);
    const change=await s.ok('/librarian/apply',post({actions,version:preview.version}));
    const remaining=await pairs();
    assert.equal(remaining.length,1);
    assert.equal(remaining[0].game.minutes,11340);
    assert.equal((await s.ok('/games')).total_minutes,11340);
    assert.equal((await s.ok('/librarian')).issues.find(x=>x.copies).game_minutes,11340);
    await s.ok('/changes/'+change.change.id+'/undo',post({}));
    assert.equal((await s.ok('/games')).total_minutes,17010);
    assert.equal((await pairs()).length,3);
    assert.deepEqual(invariantViolations(s.db),[]);
  });
}
