import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, invariantViolations, installFetchGuard } from './suite/helpers/ui-e2e-harness.js';
import { libraryWithCopies } from './suite/helpers/first-day.js';

for (const runtime of ['server', 'ios']) {
  test(runtime+' • platform hours, count, rank and pages follow the selected copies', async t => {
    const s=await startApp({runtime});
    t.after(()=>s.close());
    const {steam,xbox,psn,hades}=await libraryWithCopies(s);
    const all=await s.ok('/stats/lifetime');
    const list=query=>s.ok('/games?scope=source&'+query);
    const old=await s.ok('/games?platform=xbox');
    assert.equal(old.total_minutes,6420,'legacy callers still request whole games');
    const first=await list('platform=xbox&sort=playtime&limit=1');
    assert.equal(first.total,4);
    assert.equal(first.total_minutes,390);
    assert.equal(first.max_minutes,300);
    assert.equal(first.items[0].title,'Halo');
    const second=await list('platform=xbox&sort=playtime&offset=1&limit=1');
    assert.equal(second.items[0].id,hades);
    assert.equal(second.items[0].minutes,90);
    assert.deepEqual(second.items[0].platforms,['xbox']);
    assert.equal((await list('platform=xbox&played=false')).total,2,'no Steam history on Xbox');
    assert.equal((await list('platform=xbox&played=true')).total,2);
    assert.equal((await list('account_id='+xbox)).total_minutes,390);
    assert.equal((await list('platform=steam&account_id='+xbox)).total,0);
    assert.equal((await list('platform=xbox,steam&account_id='+steam)).total_minutes,6180);
    const both=await list('platform=xbox,steam');
    assert.equal(both.total_minutes,6570);
    assert.equal(both.total,5);
    assert.equal((await list('platform=xbox&multi=true')).total,2);
    const excluded=await list('account_id='+psn);
    assert.equal(excluded.total_minutes,0);
    assert.equal(excluded.items[0].excluded_minutes,6000);
    assert.equal((await list('platform=psn&hidden=only')).total_minutes,120);
    assert.equal((await list('platform=psn&hidden=all')).total_minutes,120);
    assert.equal((await list('platform=xbox&sort=match&q=hades')).items[0].minutes,90);
    assert.equal((await s.ok('/games?platform=xbox')).total_minutes,6420);
    assert.equal((await s.ok('/games/'+hades)).minutes,6090);
    assert.deepEqual(await s.ok('/stats/lifetime'),all);
    assert.deepEqual(invariantViolations(s.db),[]);
  });
  test(runtime+' • hidden play is counted once and ignored copies stay out of lifetime', async t => {
    const s=await startApp({runtime});
    t.after(()=>s.close());
    const {skipped}=await libraryWithCopies(s);
    const life=await s.ok('/stats/lifetime');
    assert.equal(life.total_minutes,6690);
    assert.equal(life.hidden_games,1);
    assert.equal(life.hidden_minutes,120);
    assert.equal(life.excluded_minutes,6000);
    const visible=await s.ok('/games');
    assert.equal(visible.total_minutes+life.hidden_minutes,life.total_minutes);
    assert.equal(visible.total+life.hidden_games,life.games);
    await s.ok('/entries/'+skipped,{method:'PATCH',body:{excluded:false}});
    const after=await s.ok('/stats/lifetime');
    assert.equal(after.total_minutes,12690);
    assert.equal(after.excluded_minutes,0);
    assert.equal((await s.ok('/games?scope=source&platform=psn')).total_minutes,6000);
  });
}

for (const runtime of ['server', 'ios']) {
  test(runtime+' • a logged play stays on its own copy, even in recent and trending', async t => {
    const s=await startApp({runtime});
    t.after(()=>s.close());
    const {hades,xbox}=await libraryWithCopies(s);
    const query=(platform,tail='')=>s.ok('/games?scope=source&sort=trending&q=Hades&platform='+platform+tail);
    assert.equal((await query('xbox','&recent=true')).total,0);
    await s.ok('/sessions',{method:'POST',body:{game_id:hades,minutes:47,ended_at:Date.now()-60000}});
    const manual=await query('manual','&recent=true');
    assert.equal(manual.items[0].recent_minutes,47);
    assert.equal(manual.total_minutes,47);
    const filtered=await query('xbox','&account_id='+xbox);
    assert.equal(filtered.total_minutes,90);
    assert.equal(filtered.items[0].recent_minutes,0);
    assert.equal((await query('xbox,steam','&recent=true')).total,0);
    assert.equal((await query('manual,xbox','&recent=true')).total_minutes,137);
    assert.equal((await s.ok('/stats/lifetime')).total_minutes,6690+47);
    assert.deepEqual(invariantViolations(s.db),[]);
  });
}

for (const runtime of ['server','ios']) {
  test(runtime+' • compare filters with independently counted copies on two Xbox accounts',async t=>{
    const s=await startApp({runtime});
    t.after(()=>s.close());
    const {steam,xbox,psn}=await libraryWithCopies(s,240);
    const post=body=>({method:'POST',body});
    const other=await s.ok('/accounts',post({platform:'custom',name:'Guest Xbox',sync:false}));
    const games=['Hades','Halo','Celeste','Forza Horizon 5','Uncharted',
      ...Array.from({length:121},(_,i)=>'Game '+String(i+1).padStart(4,'0'))].map((title,i)=>({
      title,id:'guest'+i,playtime_minutes:i%5===4?0:(i+1)*7,
    }));
    await s.ok('/accounts/'+other.id+'/report',post({games}));
    s.db.prepare("UPDATE entries SET platform='xbox' WHERE account_id=?").run(other.id);
    s.db.prepare("UPDATE accounts SET platform='xbox' WHERE id=?").run(other.id);
    const rows=s.db.prepare('SELECT e.game_id,e.playtime_min,e.excluded,e.account_id,e.platform,g.hidden FROM entries e JOIN games g ON g.id=e.game_id').all();
    const before=await s.ok('/stats/lifetime');
    const halo=(await s.ok('/games?scope=source&platform=xbox&multi=true&q=Halo')).items[0];
    assert.equal(halo.entry_count,2);
    assert.deepEqual(halo.platforms,['xbox']);
    assert.equal(halo.minutes,314);
    const account=await s.ok('/games?scope=source&platform=xbox&account_id='+xbox+'&q=Halo');
    assert.equal(account.items[0].minutes,300);
    for (const platform of ['xbox','steam','psn','xbox,steam','']) {
      for (const id of [xbox,other.id,steam,psn,null]) {
        if (!id && !platform) continue;
        for (const hidden of ['false','all','only']) {
          const params=new URLSearchParams({scope:'source',sort:'playtime',limit:'19',hidden});
          if (platform) params.set('platform',platform);
          if (id) params.set('account_id',String(id));
          const byId=new Map();
          for (const e of rows) {
            if (id && id!==e.account_id) continue;
            if (platform && !platform.split(',').includes(e.platform)) continue;
            if (hidden!=='all' && Boolean(e.hidden)!==(hidden==='only')) continue;
            byId.set(e.game_id,(byId.get(e.game_id)||0)+(e.excluded?0:e.playtime_min));
          }
          const ranked=[...byId].sort((a,b)=>b[1]-a[1]||a[0]-b[0]);
          const sum=ranked.reduce((acc,x)=>acc+x[1],0);
          for (const offset of [0,19]) {
            params.set('offset',String(offset));
            const result=await s.ok('/games?'+params);
            assert.equal(result.total,byId.size,String(params));
            assert.equal(result.total_minutes,sum,String(params));
            assert.equal(result.max_minutes,ranked[0]?.[1]||0,String(params));
            assert.deepEqual(result.items.map(g=>[g.id,g.minutes]),ranked.slice(offset,offset+19),String(params));
          }
        }
      }
    }
    assert.deepEqual(await s.ok('/stats/lifetime'),before);
    assert.deepEqual(invariantViolations(s.db),[]);
  });
}

for(const runtime of ['server','ios'])test(runtime+' • first visit with five thousand titles and two Xbox profiles',async t=>{
 const guard=installFetchGuard();t.after(()=>guard.restore());
 const s=await startApp({runtime});t.after(()=>s.close());
 const {xbox}=await libraryWithCopies(s,4994);
 const post=body=>({method:'POST',body});
 const guest=await s.ok('/accounts',post({platform:'custom',name:'Other Xbox',sync:false}));
 const games=Array.from({length:4994},(_,i)=>({id:'copy'+i,title:'Game '+String(i+1).padStart(4,'0'),playtime_minutes:i%3===0?0:(i+41)%619}));
 await s.ok('/accounts/'+guest.id+'/report',post({games}));
 s.db.prepare("UPDATE entries SET platform='xbox' WHERE account_id=?").run(guest.id);
 s.db.prepare("UPDATE accounts SET platform='xbox' WHERE id=?").run(guest.id);
 const life=await s.ok('/stats/lifetime');
 assert.equal(life.games,5000);
 const hours=games.reduce((sum,x)=>sum+x.playtime_minutes,0);
 assert.equal(life.total_minutes,6690+hours);
 const before=s.db.prepare('SELECT * FROM entries ORDER BY id').all();
 const snapshot=s.db.prepare('SELECT * FROM games ORDER BY id').all();
 const start=performance.now();
 const rows=[];
 let maxPage=0;
 for(let offset=0;offset<4998;offset+=120){
   const requested=performance.now();
   const data=await s.ok('/games?scope=source&platform=xbox&limit=120&sort=playtime&offset='+offset);
   maxPage=Math.max(maxPage,performance.now()-requested);
   assert.equal(data.total,4998);
   assert.equal(data.total_minutes,390+hours);
   rows.push(...data.items);
 }
 const elapsed=performance.now()-start;
 assert.equal(rows.length,4998);
 assert.equal(new Set(rows.map(g=>g.id)).size,4998);
 assert.equal(rows.reduce((sum,g)=>sum+g.minutes,0),390+hours);
 assert.ok(rows.every((g,i)=>i===0||g.minutes<=rows[i-1].minutes));
 assert.equal((await s.ok('/games?scope=source&platform=xbox&account_id='+xbox)).total_minutes,390);
 assert.equal((await s.ok('/games?scope=source&account_id='+guest.id)).total_minutes,hours);
 assert.equal((await s.ok('/games?scope=source&platform=steam&account_id='+guest.id)).total,0);
 assert.deepEqual(s.db.prepare('SELECT * FROM entries ORDER BY id').all(),before);
 assert.deepEqual(s.db.prepare('SELECT * FROM games ORDER BY id').all(),snapshot);
 assert.deepEqual(await s.ok('/stats/lifetime'),life);
 assert.deepEqual(invariantViolations(s.db),[]);
 assert.equal(guard.external.length,0);
 console.log(runtime,life.games,'games',before.length,'entries',rows.length,'results, 42 pages summed and compared',Math.round(elapsed)+'ms','slowest',Math.round(maxPage)+'ms');
});
