import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable, Writable } from 'node:stream';
import { createApp } from '../src/server.js';

// Exercise the real route and change journal in memory without a TCP listener.
function library(t, runtime) {
  const server=createApp({runtime, dbFile:':memory:', scheduler:false, password:'', dev:false});
  t.after(()=>server.close());
  const call=async(method,path,body)=>{
    const req=Object.assign(Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []),{
      method,url:'/api/v1'+path,headers:{host:'127.0.0.1','content-type':'application/json'},
      socket:{remoteAddress:'127.0.0.1'}
    });
    const parts=[];
    const res=Object.assign(new Writable({write(data,_,cb){parts.push(data);cb();}}),{
      setHeader(){},getHeader(){},writeHead(code){this.statusCode=code;this.headersSent=true;}
    });
    await server.handler(req,res);
    const text=Buffer.concat(parts).toString('utf8');
    assert.equal(res.statusCode,200,path+' '+text.slice(0,180));
    return JSON.parse(text);
  };
  return {
    call,
    file:()=>call('GET','/export'),
    total:async()=> (await call('GET','/stats/lifetime')).total_minutes,
    log:(minutes,end,note)=>call('POST','/sessions',{game_id:1,minutes,ended_at:end,note}),
    async create(kind) {
      const title='Super Smash Bros. Melee';
      if (kind==='remember') await call('POST','/playthroughs/bulk',{remember:true,rows:[
        {title,platform:'gamecube',year:null,minutes:null,status:'beaten',kept_playing:true}
      ]});
      else await call('POST','/games',{title,...(kind==='console'?{played_on:'GameCube'}:{})});
    },
  };
}

const original='2021-07-15T14:30:00Z';
const later='2021-07-16T14:30:00Z';
for (const runtime of ['server','ios']) {
  for (const kind of ['untagged','console','remember']) for (const action of ['shorten','longer','move','delete','bulk hide','two edits']) {
    test([runtime,kind,action,'then replay along with a new session'].join(' • '), async t=>{
      const a=library(t,runtime), b=library(t,runtime);
      await a.create(kind);
      const {id}=await a.log(30,original,'Do not bring this note back');
      const old=await a.file();
      await b.call('POST','/import',old);
      await b.log(12,later,'Keep this new session');
      const extended=await b.file();
      const path='/sessions/'+id;
      let wanted=30;
      switch(action) {
        case 'delete': await a.call('DELETE',path); wanted=0; break;
        case 'bulk hide': await a.call('POST','/sessions/bulk',{action:'baseline',ids:[id]}); break;
        case 'move': await a.call('PATCH',path,{started_at:'2021-07-12T15:30:00Z',ended_at:'2021-07-12T16:00:00Z',note:'Edited'}); break;
        case 'longer': wanted=95; await a.call('PATCH',path,{minutes:wanted,note:'Edited'}); break;
        case 'two edits':
          await a.call('PATCH',path,{minutes:47});
          wanted=9;
          await a.call('PATCH',path,{minutes:wanted,note:'Edited'});
          break;
        default: wanted=15; await a.call('PATCH',path,{minutes:wanted,note:'Edited'});
      }
      const current=await a.file();
      assert.equal(await a.total(),wanted);
      for (const endpoint of ['/import?dry_run=true','/import','/import']) {
        const result=await a.call('POST',endpoint,old);
        assert.equal(result.kept_sessions,1);
        assert.equal(result.sessions,0);
        assert.equal(result.baseline_minutes,0);
        assert.deepEqual((await a.file()).games,current.games);
      }
      for (const file of [extended,old,extended]) {
        await a.call('POST','/import',file);
        assert.equal(await a.total(),wanted+12);
        const sessions=(await a.file()).games.flatMap(x=>x.sessions);
        assert.deepEqual(sessions.map(s=>s.note),['bulk hide','delete'].includes(action)?
          ['Keep this new session']:['Edited','Keep this new session']);
      }
      assert.equal(await b.total(),42);
      if (!['delete','bulk hide'].includes(action)) {
        const back=await b.call('POST','/import',await a.file());
        assert.equal(back.kept_sessions,1);
        assert.equal(await b.total(),42);
        assert.deepEqual((await b.file()).games,extended.games);
      }
    });
  }
  for (const action of ['edit','delete','hide']) test(runtime+' • undo and redo '+action+' also restore replay decisions',async t=>{
    const a=library(t,runtime);
    await a.create('console');
    const {id}=await a.log(30,original,'Original');
    const old=await a.file();
    const {change}=action==='delete'?await a.call('DELETE','/sessions/'+id)
      :await a.call('PATCH','/sessions/'+id,action==='edit'?{minutes:15}:{kind:'baseline'});
    const undone=await a.call('POST','/changes/'+change.id+'/undo',{});
    assert.deepEqual((await a.file()).games,old.games);
    const preview=await a.call('POST','/import?dry_run=true',old);
    assert.equal(preview.kept_sessions,undefined);
    await a.call('POST','/changes/'+undone.change.id+'/undo',{});
    assert.equal((await a.call('POST','/import',old)).kept_sessions,1);
    assert.equal(await a.total(),action==='delete'?0:action==='edit'?15:30);
  });
}

for (const runtime of ['server','ios']) for (const order of ['old first','current first','two old versions']) {
  test(runtime+' • merged export contains '+order+' and an adjacent session', async t=>{
    const a=library(t,runtime);
    await a.create('console');
    const {id}=await a.log(30,original,'First');
    const row=async()=> (await a.file()).games[0];
    const first=(await row()).sessions[0];
    await a.call('PATCH','/sessions/'+id,{minutes:45,note:'Second'});
    const second=(await row()).sessions[0];
    await a.call('PATCH','/sessions/'+id,{minutes:15,note:'Third'});
    const current=await row();
    const third=current.sessions[0];
    const extra={minutes:20,started_at:original,ended_at:'2021-07-15T14:50:00Z',note:'Another session'};
    const sessions=order==='old first'?[first,second,third,extra]:order==='current first'?[third,second,first,extra]:[second,first,extra];
    const minutes=sessions.reduce((n,s)=>n+s.minutes,0);
    const file={format:'playtracker-export',version:1,games:[{...current,sessions,playtime_minutes:minutes,last_played:extra.ended_at}]};
    for(let n=0;n<2;n++) {
      await a.call('POST','/import',file);
      assert.equal(await a.total(),35);
      assert.deepEqual((await row()).sessions.map(s=>s.note),['Third','Another session']);
    }
  });
}

const startAt = Date.parse(original);
const play = (lib, note, start = startAt, minutes = 60) => lib.call('POST', '/sessions', {
  game_id: 1, minutes, note, started_at: start, ended_at: start + minutes * 60000,
});
async function snapshot(lib) {
  const game = (await lib.file()).games[0];
  const { total_minutes, tracked_minutes } = await lib.call('GET', '/stats/lifetime');
  const rows = (list = []) => list.map(s => [s.note, s.minutes, s.started_at]).sort();
  return { total_minutes, tracked_minutes, charted: rows(game.sessions), uncharted: rows(game.uncharted_sessions) };
}
async function replayTwice(lib, file, expected) {
  const before = await snapshot(lib);
  const preview = await lib.call('POST', '/import?dry_run=true', file);
  assert.deepEqual(await snapshot(lib), before, 'preview changed the library');
  await lib.call('POST', '/import?if_preview=' + preview.preview_id, file);
  assert.deepEqual(await snapshot(lib), expected, 'after confirmation');
  await lib.call('POST', '/import', file);
  assert.deepEqual(await snapshot(lib), expected, 'on repeat');
}

for (const runtime of ['server', 'ios']) {
  for (const same of [false, true]) {
    const next = same ? startAt : startAt + 86400000;
    const name = runtime + (same ? ' • identical times' : ' • different days');
    for (const action of ['delete', 'shorten', 'hide', 'shorten then hide']) {
      test(name + ' • ' + action + ', undo, redo and read the old file', async t => {
        const a = library(t, runtime);
        await a.create('console');
        const first = await play(a, 'First');
        await play(a, 'Second', next);
        const old = await a.file();
        const path = '/sessions/' + first.id;
        if (action === 'shorten then hide') await a.call('PATCH', path, { minutes: 15 });
        const before = await snapshot(a);
        const { change } = action === 'delete' ? await a.call('DELETE', path)
          : await a.call('PATCH', path, action === 'shorten' ? { minutes: 15 } : { kind: 'baseline' });
        const expected = await snapshot(a);
        assert.equal(expected.total_minutes, action === 'delete' ? 60 : action === 'hide' ? 120 : 75);
        const undone = await a.call('POST', '/changes/' + change.id + '/undo', {});
        assert.deepEqual(await snapshot(a), before);
        await a.call('POST', '/changes/' + undone.change.id + '/undo', {});
        assert.deepEqual(await snapshot(a), expected);
        await replayTwice(a, old, expected);
        // An export contains no record of deletions on another device.
        if (action === 'delete') return;
        const moved = library(t, runtime);
        await moved.call('POST', '/import', await a.file());
        assert.deepEqual(await snapshot(moved), expected);
        await replayTwice(moved, old, expected);
      });
    }
    for (const action of ['add', 'add hidden', 'add shortened', 'add shortened and hidden']) {
      test(name + ' • partial library, then ' + action + ' in a newer export', async t => {
        const a = library(t, runtime), b = library(t, runtime);
        await a.create('untagged');
        await play(a, 'First');
        await b.call('POST', '/import', await a.file());
        const second = await play(a, 'Second', next);
        const path = '/sessions/' + second.id;
        if (action.includes('shortened')) await a.call('PATCH', path, { minutes: 15 });
        if (action.includes('hidden')) await a.call('PATCH', path, { kind: 'baseline' });
        const file = await a.file();
        file.games[0].sessions.reverse();
        await replayTwice(b, file, await snapshot(a));
      });
    }
  }
}

for (const runtime of ['server', 'ios']) {
  for (const action of ['delete', 'shorten', 'hide']) {
    test(runtime + ' • an older twin, a local ' + action + ' and a new play outside charts', async t => {
      const a = library(t, runtime), b = library(t, runtime);
      await a.create('untagged');
      const first = await play(a, 'First');
      await play(a, 'Second');
      const old = await a.file();
      await b.call('POST', '/import', old);
      const third = await play(b, 'Third', startAt + 86400000, 30);
      await b.call('PATCH', '/sessions/' + third.id, { kind: 'baseline' });
      const path = '/sessions/' + first.id;
      if (action === 'delete') await a.call('DELETE', path);
      else await a.call('PATCH', path, action === 'shorten' ? { minutes: 15 } : { kind: 'baseline' });
      const expected = await snapshot(a);
      expected.total_minutes += 30;
      expected.uncharted.push(...(await snapshot(b)).uncharted);
      const newer = await b.file();
      newer.games[0].sessions.reverse();
      await replayTwice(a, newer, expected);
      await replayTwice(a, old, expected);
    });
  }
}
