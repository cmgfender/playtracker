// Use only trusted Vestigo source checkouts as arguments. No port, live accounts or external services.
// node scripts/check-library-upgrades.mjs <older server tree> [another tree ...]
import { strict as assert } from 'node:assert';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve, basename } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { createApp } from '../src/server.js';
import { SCHEMA_VERSION } from '../src/db.js';

const old = process.argv.slice(2);
assert(old.length,'Provide one or more trusted, older Vestigo source trees');
const password='fixture-only disconnected';
globalThis.fetch = async () => { throw new Error('Network disabled during the upgrade test'); };
const sizes = (process.env.VESTIGO_UPGRADE_SIZES || '1,33,251').split(',').map(Number);
assert(sizes.every(n=>Number.isInteger(n)&&n>=1&&n<=10000));

function request(instance, route, method, body, cookie) {
  // Older releases only expose the Node request listener. Use the real
  // handler, cookie and migration code without opening a network socket.
  const payload=body ? Buffer.from(JSON.stringify(body)) : null;
  const req=Readable.from(payload?[payload]:[]);
  Object.assign(req,{url:'/api/v1'+route,method,socket:{remoteAddress:'127.0.0.1'},
    headers:{'content-type':'application/json',host:'127.0.0.1',cookie,'content-length':String(payload?.length||0)}});
  return new Promise((accept,reject)=>{
    const timeout=setTimeout(()=>reject(Error('No response for '+route)),30000);
    const res=new EventEmitter(), headers={}, chunks=[];
    Object.assign(res,{statusCode:200,
      setHeader(k,v){headers[k.toLowerCase()]=v;},
      getHeader(k){return headers[k.toLowerCase()];},
      removeHeader(k){delete headers[k.toLowerCase()];},
      writeHead(status,h){res.statusCode=status;for(const [k,v] of Object.entries(h||{}))res.setHeader(k,v);res.headersSent=true;return res;},
      write(b){if(b!=null) chunks.push(Buffer.from(b));return true;},
      end(b){clearTimeout(timeout);res.write(b);res.writableEnded=true;res.emit('finish');res.emit('close');
        const raw=Buffer.concat(chunks).toString();
        try {accept({status:res.statusCode,body:raw?JSON.parse(raw):{},cookie:String(headers['set-cookie']||'').split(';')[0]});}
        catch {reject(Error('Unreadable response to '+route));}},
      destroy(){clearTimeout(timeout);reject(Error('Interrupted '+route));},
    });
    instance.server.emit('request',req,res);
  });
}

async function upgrade(folder,count){
  const previous=await import(pathToFileURL(resolve(folder,'src/server.js')));
  const {SCHEMA_VERSION:before}=await import(pathToFileURL(resolve(folder,'src/db.js')));
  const dir=mkdtempSync(join(tmpdir(),'vestigo-upgrade-'));
  const dbFile=join(dir,'playtracker.db');
  let instance,cookie='',phase='old';
  const start=(module)=>{instance?.close();instance=module({dbFile,password,scheduler:false,dev:false,log:()=>{}});};
  const call=async (route,body,method=body?'POST':'GET',expected=200)=>{
    const r=await request(instance,route,method,body,cookie);
    assert.equal(r.status,expected,phase+' '+method+' '+route+' returned '+r.status+' '+(r.body.error||''));
    if(route==='/auth/login'&&r.status===200){assert.ok(r.cookie);cookie=r.cookie;}
    return r.body;
  };
  const data={format:'playtracker-export',version:1,games:Array.from({length:count},(_,i)=>({
    title:'Orbit '+(10000+i),platform:'steam',notes:'旅 🎮 '+i,playtime_minutes:60,
    sessions:[{started_at:'2020-12-02T09:00:00Z',minutes:60}],
  }))};
  const check=async(n)=>{
    assert.equal((await call('/auth/status')).authenticated,true,phase+' signed in');
    const out=await call('/export');
    assert.equal(out.games.length,n,phase+' game count');
    const games=new Map(out.games.map(g=>[g.title,g]));
    for(const game of data.games){
      const actual=games.get(game.title);
      assert.equal(actual?.notes,game.notes,phase+' notes');
      assert.equal(actual?.playtime_minutes,60,phase+' minutes');
      assert.equal(actual?.sessions?.length,1,phase+' sessions');
    }
    const {db}=instance.app;
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
    assert.equal(db.prepare('PRAGMA foreign_key_check').all().length,0);
  };
  try {
    start(previous.createApp);
    await call('/auth/login',{password});
    await call('/import',data);
    await check(count);
    const original=await call('/backups',{});
    assert.ok(original.name);
    const folderName=join(dir,'backups');
    const digest=()=>createHash('sha256').update(readFileSync(join(folderName,original.name))).digest('hex');
    const hash=digest();
    phase='upgrade';
    start(createApp);
    await check(count);
    assert.equal((await call('/import',data)).unchanged,count);
    await check(count);
    await call('/games',{title:'New local game'});
    await check(count+1);
    phase='restart';
    start(createApp);
    await check(count+1);
    const oldSession=cookie;
    await call('/auth/logout',{});
    assert.equal((await call('/auth/status')).authenticated,false);
    await call('/games',undefined,'GET',401);
    await call('/auth/login',{password});
    phase='preview';
    const restore='/backups/'+encodeURIComponent(original.name)+'/restore';
    const preview=await call(restore+'?dry_run=true',{});
    assert.ok(preview.token);
    assert.equal(Boolean(preview.upgraded),before<SCHEMA_VERSION);
    assert.equal(digest(),hash);
    await check(count+1);
    phase='restore';
    const result=await call(restore,{token:preview.token});
    assert.ok(result.safety);
    assert.equal(digest(),hash);
    assert.ok(!readdirSync(folderName).some(f=>f.endsWith('.partial')));
    await call(restore,{token:preview.token},'POST',409);
    start(createApp);
    const stale=await request(instance,'/auth/status','GET',undefined,oldSession);
    assert.equal(stale.body.authenticated,false,'signed-out device stayed signed out after restore');
    if(!(await call('/auth/status')).authenticated)await call('/auth/login',{password});
    await check(count);
    const undo=await call('/backups/'+encodeURIComponent(result.safety)+'/restore?dry_run=true',{});
    assert.equal(undo.after.games,count+1);
    assert.equal((await call('/stats/lifetime')).total_minutes,count*60);
    console.log('PASS',basename(folder),before,'to',SCHEMA_VERSION,count);
  } catch(err) {throw new Error(phase+' '+err.message,{cause:err});}
  finally{instance?.close();rmSync(dir,{recursive:true,force:true});}
}
for(const path of old)for(const size of sizes){
  try{await upgrade(path,size);}
  catch(e){console.error('FAIL',basename(path),size,e.stack,e.cause?.stack?.split('\n').slice(0,3).join('\n'));process.exitCode=1;}
}
