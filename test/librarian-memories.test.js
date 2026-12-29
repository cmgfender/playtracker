import test from 'node:test';
import assert from 'node:assert/strict';
import {startApp,invariantViolations} from './suite/helpers/ui-e2e-harness.js';
import {memoryRows} from '../public/memories.js';
import {exportChunks,parseCsv} from '../src/services/importer.js';

const post=body=>({method:'POST',body});
const patch=body=>({method:'PATCH',body});
const bulk='/playthroughs/bulk';
const melee={title:'Super Smash Bros. Melee',platform:'gamecube',status:'beaten',year:null,minutes:null,kept_playing:true};
const after={remember:true,rows:[melee]};
const setups=async(t,runtime)=>{
  const s=await startApp({runtime});
  t.after(()=>s.close());
  return s;
};
const undo=(s,change)=>s.ok('/changes/'+change.id+'/undo',post({}));
const read=(s,id)=>s.ok('/games/'+id);
const empty=s=>assert.equal(s.db.prepare('SELECT count(*) n FROM games').get().n,0);
const days=s=>s.db.prepare('SELECT count(*) n FROM play_days').get().n;
const summary=s=>s.db.prepare('SELECT g.status,g.started_on,g.beaten_on,g.completed_on,g.dropped_on,e.playtime_min,e.first_played_at,e.last_played_at,e.meta FROM games g JOIN entries e ON e.game_id=g.id').get();

for(const runtime of ['server','ios']) {
  for(const status of [null,'playing','paused','dropped','beaten','completed']){
    for(const more of (['beaten','completed'].includes(status) ? [true,false] : [false])) {
      test(runtime+' • '+(status||'played')+(more?' and kept playing':'')+' • optional year and time are independent',async t=>{
        const s=await setups(t,runtime);
        for(const year of [null,2001,2006]){
          for(const minutes of [null,30,1530]){
            const picks=new Map([[melee.title,{game:melee,year:year?String(year):'',hours:minutes?String(minutes/60):'',status,kept:more,finish:''}]]); // (finish '': "not sure when")
            const rows=memoryRows(picks);
            const payload=post({remember:true,rows});
            const preview=await s.ok(bulk+'?dry_run=true',payload);
            assert.equal(preview.effect.total.after-preview.effect.total.before,minutes || 0);
            empty(s);
            const result=await s.ok(bulk,payload);
            const row=summary(s);
            assert.equal(row.status,status||'unset');
            assert.equal(row.playtime_min,minutes||0);
            assert.equal(!!JSON.parse(row.meta).kept_playing,more);
            assert.equal(row.beaten_on,null);
            assert.equal(row.completed_on,null);
            assert.equal(row.dropped_on,null);
            if (!year) {
              for (const d of ['started_on','beaten_on','completed_on','first_played_at','last_played_at']) assert.equal(row[d],null,d);
            }
            if (!minutes || !year) assert.equal(days(s),0);
            else {
              const totals=s.db.prepare('SELECT min(day) first,sum(minutes) n FROM play_days').get();
              assert.equal(totals.n,minutes);
              assert.ok(totals.first>=(year===2001?'2001-12-03':'2006-01-01'));
            }
            const game=await read(s,result.game_ids[0]);
            assert.equal(game.played,true);
            if(more) assert.equal(game.dates.beaten.clue,null,'playing after the ending cannot date a win');
            assert.equal(!!game.entries[0].meta.kept_playing,more);
            assert.equal((await s.ok('/librarian/checks/finished-no-play')).total,0);
            await undo(s,result.change);
            empty(s);
            assert.equal(days(s),0);
          }
        }
        assert.deepEqual(invariantViolations(s.db),[]);
      });
    }
  }

  test(runtime+' • correcting “kept playing” edits just one memory with preview, Undo and no added hours',async t=>{
    const s=await setups(t,runtime);
    const saved=await s.ok(bulk,post({remember:true,rows:[{...melee,minutes:1530}]}));
    const row=saved.items[0];
    const url='/entries/'+row.playthrough_id;
    const kept=async()=>!!(await read(s,row.game_id)).entries[0].meta.kept_playing;
    const change=patch({kept_playing:false});
    await s.ok(url+'?dry_run=true',change);
    assert.equal(await kept(),true);
    const changed=await s.ok(url,change);
    assert.equal(await kept(),false);
    assert.equal(summary(s).status,'beaten');
    assert.equal(summary(s).playtime_min,1530);
    assert.equal(days(s),0);
    await undo(s,changed.change);
    assert.equal(await kept(),true);
    assert.equal((await s.api(url,patch({kept_playing:true,playtime_min:80}))).status,400);
    assert.equal(summary(s).playtime_min,1530);
    assert.equal((await s.ok('/games')).total,1);
    assert.deepEqual(invariantViolations(s.db),[]);
  });

  for (const format of ['csv','json']) test(runtime+' • '+format+' round trip keeps a victory without inventing a time or a date',async t=>{
    const s=await setups(t,runtime);
    await s.ok(bulk,post({remember:true,rows:[melee,{title:'Super Mario 64',platform:'n64',status:'beaten',minutes:1530,kept_playing:true}]}));
    const content=[...exportChunks(s.db,format)].join('');
    const target=await setups(t,runtime);
    const request=post(format==='csv'?{csv:content}:JSON.parse(content));
    await target.ok('/import',request);
    await target.ok('/import',request);
    const rows=target.db.prepare('SELECT g.status,g.beaten_on,e.meta,e.playtime_min FROM entries e JOIN games g ON g.id=e.game_id ORDER BY playtime_min').all();
    assert.deepEqual(rows.map(x=>[x.status,x.beaten_on,x.playtime_min,JSON.parse(x.meta).kept_playing]),[['beaten',null,0,true],['beaten',null,1530,true]]);
    assert.equal(days(target),0);
    assert.deepEqual(invariantViolations(target.db),[]);
  });

  test(runtime+' • an invalid finish choice cannot slip into a batch at preview or save',async t=>{
    const s=await setups(t,runtime);
    for(const bad of [{status:null},{status:'paused'},{kept_playing:'false'}]){
      for(const path of [bulk+'?dry_run=true',bulk]){
        const r=await s.api(path,post({remember:true,rows:[{title:'Super Mario 64',platform:'n64',minutes:10},{...melee,...bad}]}));
        assert.equal(r.status,400);
        empty(s);
      }
    }
    await s.ok(bulk,post(after));
    assert.equal((await s.api(bulk,post(after))).status,409);
  });
}

for (const runtime of ['server','ios']) test(runtime+' • hours remembered later keep the original year and play',async t=>{
  const s=await setups(t,runtime);
  for (const year of [null,2001,2006]){
    const saved=await s.ok(bulk,post({remember:true,rows:[{...melee,year}]}));
    const {game_id,playthrough_id}=saved.items[0];
    const actions=[{type:'hours',entry:playthrough_id,game:game_id,expected:0,minutes:1530}];
    const url='/librarian/apply';
    const preview=await s.ok(url+'?dry_run=true',post({actions}));
    assert.equal(summary(s).playtime_min,0);
    const applied=await s.ok(url,post({actions,version:preview.version}));
    const g=await read(s,game_id);
    assert.equal(g.entries.length,1);
    assert.equal(g.entries[0].meta.kept_playing,true);
    assert.equal(g.dates.beaten.on,null);
    assert.equal(g.entries[0].playtime_min,1530);
    const chart=s.db.prepare('SELECT min(day) first,max(day) last,sum(minutes) n FROM play_days').get();
    assert.equal(chart.n,year ? 1530 : null);
    if (year) {
      assert.ok(chart.first>=(year===2001?'2001-12-03':'2006-01-01'));
      assert.ok(chart.last<=year+'-12-31');
    }
    await undo(s,applied.change);
    assert.equal(summary(s).playtime_min,0);
    assert.equal(days(s),0);
    await undo(s,saved.change);
    empty(s);
  }
});

// Run with --expose-gc to force statement collection between chunks on older Node releases.
test('Both export formats can pause between chunks without losing games',async t=>{
  const s=await setups(t,'server');
  const games=Array.from({length:200},(_,i)=>({title:'Shelf '+i,platform:'steam',notes:'x'.repeat(800),playtime_minutes:23}));
  await s.ok('/import',post({games}));
  await s.ok(bulk,post(after));
  for(const format of ['json','csv']){
    const parts=[];
    for(const part of exportChunks(s.db,format)){
      parts.push(part);
      await new Promise(resolve=>setImmediate(resolve));
      globalThis.gc?.();
    }
    assert.ok(parts.length>2);
    const data=parts.join('');
    const rows=format==='json'?JSON.parse(data).games:parseCsv(data);
    assert.equal(rows.length,games.length+1);
    assert.equal(new Set(rows.map(x=>x.title)).size,rows.length);
    assert.ok(rows.find(x=>x.title===melee.title).kept_playing);
    const interrupted=exportChunks(s.db,format);
    interrupted.next();
    interrupted.next();
    interrupted.return();
    assert.equal(s.db.prepare('SELECT COUNT(*) n FROM games').get().n,rows.length);
  }
});

const playYear=(g,year)=>{
  const e=g.entries[0];
  return {memory_year:year,expected_copy:e.copy_version,expected_year:e.year_options.year,expected_game:g.id,expected_entry:e.ext_id,expected_minutes:e.playtime_min,expected_platform:e.year_options.platform};
};
for(const runtime of ['server','ios']){
  for (const minutes of [null,1530]) test(runtime+' • I only remember the year later, '+(minutes?'with':'without')+' hours',async t=>{
    const s=await setups(t,runtime);
    const result=await s.ok(bulk,post({remember:true,rows:[{...melee,minutes}]}));
    const {game_id,playthrough_id}=result.items[0];
    const game=()=>read(s,game_id);
    const url='/entries/'+playthrough_id+'/history';
    const initial=await game();
    assert.equal(initial.entries[0].year_options.min,2001);
    const body=playYear(initial,2001);
    for(const y of [true,2000,2001.5,2098,'2001','']) assert.equal((await s.api(url,patch({...body,memory_year:y}))).status,400);
    assert.equal((await s.api(url,patch({...body,minutes:15}))).status,400);
    await s.ok(url+'?dry_run=true',patch(body));
    assert.equal(summary(s).first_played_at,null);
    await s.ok(url,patch(body));
    assert.equal((await s.api(url,patch(body))).status,409);
    const g=await game();
    assert.equal(g.dates.beaten.on,null);
    assert.equal(g.entries[0].year_options.year,2001);
    assert.equal(new Date(g.entries[0].first_played_at).getMonth(),11);
    assert.equal(new Date(g.entries[0].first_played_at).getDate(),3);
    assert.equal(g.entries[0].playtime_min,minutes||0);
    assert.equal(g.entries[0].meta.kept_playing,true);
    const chart=s.db.prepare('SELECT min(day) first, sum(minutes) n FROM play_days').get();
    assert.equal(chart.n,minutes);
    if (minutes) assert.ok(chart.first>='2001-12-03');
    const actions=[{type:'hours',entry:playthrough_id,game:game_id,expected:minutes||0,minutes:20000*60}];
    assert.equal((await s.api('/librarian/apply?dry_run=true',post({actions}))).status,400);
    const remove=await s.ok(url,patch(playYear(g,null)));
    assert.equal(summary(s).first_played_at,null);
    assert.equal(summary(s).last_played_at,null);
    assert.equal(days(s),0);
    assert.equal((await game()).entries[0].year_options.year,null);
    await undo(s,remove.change);
    assert.equal((await game()).entries[0].year_options.year,2001);
    assert.deepEqual(invariantViolations(s.db),[]);
  });
}

for (const format of ['csv','json']) test(format+' • restoring a year with no known launch day keeps the year and its place on the chart',async t=>{
  const s=await setups(t,'server');
  const target=await setups(t,'ios');
  await s.ok(bulk,post({remember:true,rows:[
    {title:'SSX',platform:'ps2',status:'beaten',kept_playing:true,year:2000,minutes:450},
    {...melee,year:2001,minutes:60}
  ]}));
  const content=[...exportChunks(s.db,format)].join('');
  const request=post(format==='csv'?{csv:content}:JSON.parse(content));
  await target.ok('/import',request);
  await target.ok('/import',request);
  const games=target.db.prepare('SELECT id,title FROM games ORDER BY title').all();
  assert.equal(games.length,2);
  for(const {title,id} of games){
    const g=await read(target,id);
    const ssx=title.startsWith('SSX');
    assert.equal(g.entries.length,1);
    assert.equal(g.entries[0].year_options?.year,ssx?2000:2001,title);
    assert.equal(g.entries[0].playtime_min,ssx?450:60);
    assert.equal(g.dates.beaten.on,null);
    const chart=target.db.prepare('SELECT min(day) first, max(day) last, sum(minutes) n FROM play_days WHERE game_id=?').get(id);
    assert.equal(chart.n,ssx?450:60);
    assert.ok(ssx ? chart.first>='2000-01-01' && chart.last<='2000-12-31' : chart.first>='2001-12-03' && chart.last<='2001-12-31',JSON.stringify(chart));
  }
});

// The importer receives UTC instants. Model a file from each side of the
// date line without changing the time zone of other tests in this process.
for (const format of ['json','csv']) for (const shift of [-22,22]) {
  test(format+' • remembered calendar years survive a '+shift+' hour zone shift'+(format==='json'?' and an exact session stays put':''),async t=>{
    const s=await setups(t,'server');
    const target=await setups(t,'ios');
    const start=new Date(2001,11,3).getTime();
    // (25.5 hours from December 3 run on into January: two days for each hour)
    const end=new Date(2002,0,23).getTime()-1;
    const moved=ms=>new Date(ms+shift*3600000).toISOString();
    const stamp=Date.UTC(2020,5,20,10,42);
    await s.ok(bulk,post({remember:true,rows:[{...melee,minutes:1530,year:2001}]}));
    await s.ok('/import',post({games:[{title:'Afternoon',platform:'steam',playtime_minutes:37,sessions:[{started_at:stamp-37*60000,ended_at:stamp,minutes:37}]}]}));
    const file=[...exportChunks(s.db,format)].join('')
      .replaceAll(new Date(start).toISOString(),moved(start))
      .replaceAll(new Date(end).toISOString(),moved(end));
    assert.ok(file.includes(moved(start)));
    const request=post(format==='json'?JSON.parse(file):{csv:file});
    await target.ok('/import',request);
    await target.ok('/import',request);
    const [row]=target.db.prepare("SELECT game_id,first_played_at,last_played_at,playtime_min FROM entries WHERE ext_id LIKE 'playthrough:%'").all();
    const g=await read(target,row.game_id);
    assert.equal(g.entries.length,1);
    assert.equal(g.entries[0].year_options.year,2001);
    assert.equal(row.first_played_at,start);
    assert.equal(row.last_played_at,end);
    assert.equal(row.playtime_min,1530);
    const chart=target.db.prepare('SELECT min(day) first,max(day) last,sum(minutes) n FROM play_days WHERE game_id=?').get(row.game_id);
    assert.equal(chart.n,1530);
    assert.ok(chart.first>='2001-12-03' && chart.last>'2001-12-31' && chart.last<='2002-01-22',JSON.stringify(chart));
    if (format==='json') {
      const sessions=target.db.prepare("SELECT ended_at,minutes FROM sessions WHERE kind='play'").all();
      assert.deepEqual(sessions.map(x=>[x.ended_at,x.minutes]),[[stamp,37]]);
    }
    assert.equal(target.db.prepare('SELECT COUNT(*) n FROM games').get().n,2);
    assert.deepEqual(invariantViolations(target.db),[]);
  });
}

for (const runtime of ['server','ios']) {
  test(runtime+' • the year I played dates the result unless I say I am not sure, even by hand',async t=>{
    const s=await setups(t,runtime);
    for (const remember of [true,false]) {
      for (const status of ['beaten','completed','dropped']) {
        const col={beaten:'beaten_on',completed:'completed_on',dropped:'dropped_on'}[status];
        for (const kept of status==='dropped' ? [false] : [true,false]) {
          // (finish: nothing said, the year stands; '': not sure; a year: my own answer)
          for (const finish of [undefined,'','2001']) {
            const confirmed=finish!=='';
            const rows=memoryRows(new Map([['pick',{game:melee,year:'2001',finish,status,kept,hours:'1.5'}]]));
            const body=post({remember,rows});
            await s.ok(bulk+'?dry_run=true',body);
            empty(s);
            const r=await s.ok(bulk,body);
            const g=summary(s);
            for(const date of ['beaten_on','completed_on','dropped_on']) assert.equal(g[date],date===col && confirmed ? '2001':null);
            assert.equal(g.playtime_min,90);
            assert.equal(g.status,status);
            assert.equal(!!JSON.parse(g.meta).kept_playing,kept);
            await undo(s,r.change);
            empty(s);
          }
        }
      }
    }
    for(const bad of [{status_year:2000},{status_year:true},{status_year:'2001'},{status_year:2001,year:null},
      {status_year:2001,status:'playing',kept_playing:false}]) {
      const r=await s.api(bulk,post({remember:true,rows:[{...melee,year:2001,...bad}]}));
      assert.equal(r.status,400);
      empty(s);
    }
    assert.deepEqual(invariantViolations(s.db),[]);
  });
}
