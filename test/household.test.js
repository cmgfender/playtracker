import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { DatabaseSync } from 'node:sqlite';
import { gunzipSync } from 'node:zlib';
import { providers } from '../src/providers/index.js';
import { createApp } from '../src/server.js';
import { SCHEMA_VERSION } from '../src/db.js';

const owner = { household:'The Back Row', name:'Alex', password:'Alex reads here', current:'Example server', device:'Shared tablet' };
const sam = { name:'Sam', password:'Sam plays here', device:'Phone' };
const quiet = { info(){}, warn(){}, error(){} };
async function fixture(t, serverPassword=owner.current) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'vg-family-'));
  const dbFile = path.join(folder, 'vestigo.db');
  const dir = dbFile + '.household';
  let app, base;
  async function restart(file = dbFile) {
    app?.close();
    app = createApp({ dbFile:file, password:serverPassword, scheduler:false, log:quiet });
    await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
    base = 'http://127.0.0.1:' + app.server.address().port + '/api/v1/';
  }
  t.after(() => { app?.close(); fs.rmSync(folder, { recursive:true, force:true }); });
  await restart();
  function client() {
    const jar = new Map();
    const client = {
      async request(route, body, status = 200, more = {}, method = body ? 'POST' : 'GET') {
        const headers = { cookie:[...jar].map(([k,v]) => k+'='+v).join('; '), 'content-type':'application/json',
          'x-vestigo-household':'1', ...(client.id ? { 'x-vestigo-device':client.id } : {}), ...more };
        const r = await fetch(base+route, { headers, method, body:body && JSON.stringify(body) });
        for (const cookie of r.headers.getSetCookie()) {
          const [key, value] = cookie.split(';')[0].split('=');
          jar.set(key, value);
        }
        const data = await r.json();
        assert.equal(r.status, status, route+' '+JSON.stringify(data).slice(0,250));
        return data;
      },
      async act(action, body = {}, status = 200) {
        const data = await client.request('household/'+action, body, status);
        if (data.device) client.id = data.device;
        return data;
      },
      async setup() {
        await client.request('auth/login', { password:owner.current });
        return client.act('setup', owner);
      },
      async add(other, profile = sam, role = 'Member') {
        const invite = await client.act('add', { name:profile.name, color:1, role });
        return other.act('accept', { token:invite.token, password:profile.password, device:profile.device });
      },
    };
    return client;
  }
  return { alex:client(), client, base:() => base, restart, stop:()=>app.close(), dir, dbFile, root:app.app };
}

test('the longest supported solo password works through setup and the first private unlock', async t => {
  const current='p'.repeat(1024);
  const { alex, client }=await fixture(t,current);
  await alex.request('auth/login',{password:current});
  await alex.act('setup',{...owner,current});
  const result=await client().act('unlock',{name:owner.name,password:owner.password,device:'My phone'});
  assert.equal(result.me.name,owner.name);
});

test('solo library survives a failed recovery copy, migration and restart. A server cookie is not a member grant', async t => {
  const {alex, client, restart, dir} = await fixture(t);
  await alex.act('setup', owner, 403);
  await alex.request('auth/login', { password:owner.current });
  const old = client();
  await old.request('auth/login', { password:owner.current });
  await alex.request('games', { title:'Kept Game' });
  fs.writeFileSync(dir, 'blocked');
  await alex.act('setup', owner, 409);
  assert.equal((await alex.request('games')).total, 1);
  fs.unlinkSync(dir);
  await alex.act('setup', owner);
  const copy = new DatabaseSync(path.join(dir,'before-household.db'), { readOnly:true });
  try { assert.equal(copy.prepare('SELECT title FROM games').get().title, 'Kept Game'); } finally { copy.close(); }
  await old.request('games', null, 401);
  await old.request('auth/login', { password:owner.current }, 403);
  assert.deepEqual((await old.request('auth/status')).household.people, []);
  await restart();
  assert.equal((await alex.act('view')).household,owner.household);
  assert.equal((await alex.request('games')).items[0].title, 'Kept Game');
  await alex.act('setup', owner, 409);
});

test('separate stores, overlapping IDs, imports, tokens, backups, TV approval and no owner fallback', async t => {
  const {alex, client, restart, dir} = await fixture(t);
  await alex.setup();
  const a = await alex.request('games', {title:'Blue Prince'});
  await alex.request('sessions', {game_id:a.id, minutes:45, note:'private'});
  await alex.request('accounts', {platform:'custom', name:'Console', config:{platform_label:'Console'}});
  const s = client();
  const {me} = await alex.add(s);
  assert.equal((await s.request('games')).total, 0);
  assert.equal((await s.request('accounts')).length, 0);
  const account={platform:'steam',config:{api_key:'sample',steam_id:'76561197960287930'},sync:false};
  await alex.request('accounts',account);
  const unavailable=await s.request('accounts',account,409);
  assert.equal(unavailable.error.includes('Alex'),false);
  assert.equal((await s.request('accounts')).length,0);
  const b = await s.request('games', {title:'Blue Prince'});
  await s.request('sessions', {game_id:b.id, minutes:20});
  await s.act('add', {name:'Eve', role:'Member', color:2}, 403);
  assert.equal((await s.request('games')).total_minutes,20);
  assert.equal((await alex.request('games')).total_minutes,45);
  assert.notEqual((await s.request('backups')).dir, (await alex.request('backups')).dir);
  const tv = client();
  const pair = await tv.request('pair', {name:'TV'});
  await s.request('pair/approve',{code:pair.code});
  const {token} = await tv.request('pair/'+pair.id);
  const headers = { authorization:'Bearer '+token };
  assert.equal((await tv.request('games', null, 200, headers)).total_minutes,20);
  await tv.request('games', {title:'No'}, 403, headers);
  await tv.request('household/view', {}, 403, headers);
  await restart();
  assert.equal((await s.request('games')).total_minutes,20);
  const f = path.join(dir, me.id, 'library.db');
  fs.renameSync(f, f+'.missing');
  await s.request('games', null, 503);
  assert.equal((await s.request('auth/status')).household.unavailable,true);
  assert.equal(fs.existsSync(f),false);
  assert.equal((await alex.request('games')).total_minutes,45);
  fs.renameSync(f+'.missing',f);
});

test('a misplaced library is never opened as another member or as a solo installation',async t=>{
  const {alex,client,dir,dbFile,stop,restart} = await fixture(t);
  await alex.setup();
  const s = client(), lee = client();
  const samProfile = await alex.add(s);
  const other = await alex.add(lee,{...sam,name:'Lee'});
  await lee.request('games',{title:'Private library'});
  stop();
  const file = path.join(dir,other.me.id,'library.db');
  fs.copyFileSync(file,path.join(dir,samProfile.me.id,'library.db'));
  assert.throws(()=>createApp({dbFile:file, scheduler:false, log:quiet}), /Household unavailable/);
  await restart();
  await s.request('games',null,503);
  assert.equal((await lee.request('games')).total,1);
  assert.equal((await alex.request('games')).total,0);
  stop();
  fs.copyFileSync(file,dbFile);
  assert.throws(()=>createApp({dbFile,scheduler:false,log:quiet}),/Household unavailable/);
});

test('only the household owner can check an address, and a phone check never grants a visit',async t=>{
  const {alex,client}=await fixture(t);
  await alex.setup();
  const member=client(), phone=client();
  await alex.add(member);
  const address='https://games.example.org';
  for (const action of ['start-check','finish-check','forget-address']) {
    await member.act(action,{address},403);
    await phone.act(action,{address},401);
  }
  assert.equal('access' in await member.act('view'),false);
  for (const invalid of ['http://games.example.org','https://localhost','https://user@example.org','https://example.org/path','https://example.org?key=x','https://example.org/#join=sample','https://example.org:999999','https://127.0.0.1']) {
    await alex.act('start-check',{address:invalid},400);
  }
  const first=await alex.act('start-check',{address});
  const second=await alex.act('start-check',{address:address+'/'});
  assert.deepEqual(Object.keys(second).sort(),['id','origin']);
  assert.equal(second.origin,address);
  await phone.act('answer-check',{id:first.id},410);
  await phone.act('answer-check',{id:second.id},400);
  await alex.act('finish-check',{id:second.id,code:'123456'},400);
  await phone.act('inspect',{token:second.id},410);
  await phone.request('games',undefined,401);
  assert.equal((await alex.act('view')).access.address,null);
  await alex.act('forget-address');
  await phone.act('answer-check',{id:second.id},410);
});

test('a checked household address is temporary and bound to the initiating owner device',async ()=>{
  const {HouseholdAccess}=await import('../src/household-access.js');
  const access=new HouseholdAccess();
  const origin='https://games.example.org:8443';
  const req={headers:{origin,host:'games.example.org:8443'}};
  const owner='first tablet';
  const {id}=access.start(owner,origin);
  assert.throws(()=>access.answer({headers:{...req.headers,host:'other.example.org'}},id),/different address/);
  const {code}=access.answer(req,id);
  assert.throws(()=>access.finish('second tablet',id,code),/Check ended/);
  access.finish(owner,id,code);
  assert.equal(access.checked(owner),origin);
  assert.equal(access.checked('second tablet'),null);
  assert.throws(()=>access.finish(owner,id,code),/Check ended/);
  const replacement=access.start(owner,'https://new.example.org');
  access.pending.expires=0;
  assert.throws(()=>access.answer(req,replacement.id),/Check ended/);
  assert.equal(access.checked(owner),origin);
  access.saved.until=0;
  assert.equal(access.checked(owner),null);
  assert.equal(new HouseholdAccess().checked(owner),null);
});

test('invite expiry, cancellation, replay, child restrictions and device-specific revocation', async t => {
  const {alex,client,dir} = await fixture(t);
  await alex.setup();
  const add = () => alex.act('add', {name:'Lee', color:2, role:'Child'});
  const lee = client();
  const inv = await add();
  const db = new DatabaseSync(path.join(dir,'members.db'));
  db.exec('UPDATE invitations SET expires=0'); db.close();
  await lee.act('inspect', {token:inv.token}, 410);
  const renewed = await alex.act('renew', {id:inv.member.id});
  await alex.act('cancel', {invitation:(await alex.act('view')).invitations[0].id});
  await lee.act('accept', {token:renewed.token,password:sam.password}, 410);
  const invite = await add();
  await lee.act('accept', {token:invite.token, password:sam.password});
  await client().act('accept', {token:invite.token, password:sam.password},410);
  await lee.request('accounts', {name:'Console'},403);
  await lee.request('export', null,403);
  await lee.act('pair', {},403);
  await lee.act('add', {name:'Joe'},403);
  await lee.act('share', {},403);
  const approved=await alex.request('games',{title:'Approved title'});
  const item=await alex.act('share',{game:approved.id,title:approved.title,recipient:invite.member.id});
  assert.equal((await lee.act('view')).sharedGames.length,1);
  await lee.act('save',{offer:item.id});
  await lee.request('games',{title:'Not approved'},403);
  const childGame = (await lee.request('games')).items[0];
  await lee.request('sessions',{game_id:childGame.id,minutes:15});
  assert.equal((await alex.request('games')).total_minutes,0);
  await client().act('unlock', {name:'Lee',password:sam.password},403);
  const second = client();
  const pair = await alex.act('pair',{id:invite.member.id});
  const request = await second.act('accept',{token:pair.token,device:'Second phone'});
  assert.deepEqual(await second.act('claim',{proof:request.proof}),{pending:true});
  await second.request('games',null,401);
  const pending = (await alex.act('view')).invitations[0];
  await lee.act('approve',{invitation:pending.id,code:request.code},403);
  await alex.act('approve',{invitation:pending.id,code:'000000'},403);
  await alex.act('approve',{invitation:pending.id,code:request.code});
  await second.act('claim',{proof:request.proof});
  await second.act('claim',{proof:request.proof},410);
  await alex.act('revoke',{device:second.id});
  await second.request('games',null,401);
  assert.equal((await lee.request('games')).total_minutes,15);
});

test('only the requesting child device can use an owner-approved export, once and before expiry',async t=>{
  const {alex,client,restart}=await fixture(t);
  const lee=client(), other=client(), s=client();
  await alex.setup();
  await alex.add(s);
  const {me}=await alex.add(lee,{...sam,name:'Lee'},'Child');
  await alex.request('games',{title:'Only Alex'});
  const game=await alex.request('games',{title:'Lee’s approved game'});
  const share=await alex.act('share',{game:game.id,title:game.title,recipient:me.id});
  await lee.act('save',{offer:share.id});
  const pair=await alex.act('pair',{id:me.id});
  const {proof,code}=await other.act('accept',{token:pair.token,device:'Other tablet'});
  await alex.act('approve',{invitation:(await alex.act('view')).invitations[0].id,code});
  await other.act('claim',{proof});
  await s.act('requestExport',{},403);
  const ask=async ()=>{
    await lee.act('requestExport');
    const [item]=(await alex.act('view')).exports;
    assert.equal(item.member,me.id);
    assert.equal(item.label,sam.device);
    assert.equal(item.approved,false);
    return item.id;
  };
  const approve=id=>alex.act('approveExport',{id,current:owner.password});
  const download=(who,id,status)=>who.request('export',null,status,{'x-vestigo-export':id});
  const id=await ask();
  assert.deepEqual((await other.act('view')).exports,[]);
  assert.deepEqual((await s.act('view')).exports,[]);
  await lee.act('approveExport',{id,current:owner.password},403);
  await s.act('approveExport',{id,current:sam.password},404);
  await alex.act('approveExport',{id,current:'wrong password'},403);
  await download(lee,id,403);
  assert.deepEqual(await approve(id),{ok:true});
  await download(other,id,403);
  await download(alex,id,403);
  const copy=await download(lee,id,200);
  assert.deepEqual(copy.games.map(g=>g.title),['Lee’s approved game']);
  await download(lee,id,403);
  const cancelled=await ask();
  await approve(cancelled);
  await alex.act('cancelExport',{id:cancelled});
  await download(lee,cancelled,403);
  const expired=await ask();
  await approve(expired);
  const now=Date.now;
  try {
    Date.now=()=>now()+11*60_000;
    await download(lee,expired,403);
    assert.deepEqual((await alex.act('view')).exports,[]);
  } finally { Date.now=now; }
  const prior=await ask();
  await approve(prior);
  await restart();
  await download(lee,prior,403);
  const locked=await ask();
  await approve(locked);
  await lee.act('lock');
  await lee.act('unlock',{name:'Lee',password:sam.password});
  await download(lee,locked,403);
  assert.deepEqual((await alex.act('view')).exports,[]);
});

// Import tests supply their own library. Keep the follow-up metadata work
// local too, so an offline Unraid run never waits for provider timeouts.
function localSteamFixture(t) {
  t.mock.method(providers.steam,'wishlist',async()=>null);
  t.mock.method(providers.steam,'enrich',async()=>({updates:[]}));
  t.mock.method(providers.steam,'resolveCovers',async()=>({covers:{},checked:[]}));
}

test('a provider outage and restart preserve local play without duplicating a replayed import',async t=>{
  const {alex,client,root,restart}=await fixture(t);
  const s=client();
  localSteamFixture(t);
  const prior=providers.steam.fetchLibrary;
  t.after(()=>{providers.steam.fetchLibrary=prior;});
  let offline=false;
  providers.steam.fetchLibrary=async()=>{
    if (offline) throw new Error('offline fixture');
    return {items:[{extId:'100',title:'Imported game',playtimeMin:45}],state:{steamid64:'76561197960287930'}};
  };
  await alex.setup();
  await alex.add(s);
  const account=await alex.request('accounts',{platform:'steam',config:{api_key:'sample',steam_id:'76561197960287930'},sync:false});
  await root.sync.sync(account.id);
  assert.equal((await alex.request('games')).total_minutes,45);
  offline=true;
  await assert.rejects(root.sync.sync(account.id),/offline fixture/);
  const game=await alex.request('games',{title:'LAN game'});
  await alex.request('sessions',{game_id:game.id,minutes:20,note:'local marker'});
  await restart();
  assert.equal((await alex.request('games')).total_minutes,65);
  offline=false;
  for (let i=0;i<2;i++) await alex.request('accounts/'+account.id+'/sync',{wait:true});
  assert.equal((await alex.request('games')).total_minutes,65);
  assert.equal((await alex.request('games')).total,2);
  assert.equal((await s.request('games')).total,0);
  assert.ok(JSON.stringify(await alex.request('export')).includes('local marker'));
});

test('switch clears grants, a stale tab cannot write, recovery and pause never revive old sessions',async t=>{
  const {alex,client} = await fixture(t);
  const {me} = await alex.setup();
  const s = client();
  const joined = await alex.add(s);
  const stale = alex.id;
  await alex.act('switch');
  await alex.request('games',null,401);
  const picker = await alex.request('auth/status');
  assert.deepEqual(picker.household.people.map(m=>m.name),['Alex','Sam']);
  await alex.act('unlock',sam);
  await alex.request('games',{title:'Lost'},401,{'x-vestigo-device':stale});
  assert.equal((await s.request('games')).total,0);
  await alex.act('lock');
  await alex.act('unlock',owner);
  await alex.act('pause',{id:me.id},403);
  await alex.act('archive',{id:me.id,current:owner.password},403);
  await alex.act('pause',{id:joined.me.id});
  await s.request('games',null,401);
  await alex.act('resume',{id:joined.me.id});
  await s.request('games',null,401);
  await s.act('unlock',sam);
  const another = client();
  const recover = {name:'Sam', code:joined.recovery, password:'New personal secret'};
  await another.act('recover',recover);
  await s.request('games',null,401);
  await s.act('recover',recover,403);
  await alex.act('archive',{id:joined.me.id,current:owner.password});
  await another.request('games',null,401);
  await alex.act('restore',{id:joined.me.id});
  await another.request('games',null,401);
  await another.act('unlock',recover);
  await alex.act('transfer',{id:joined.me.id,current:owner.password});
  await another.act('acceptOwner',{current:recover.password});
  assert.equal((await alex.act('view')).me.role,'Member');
  assert.equal((await another.act('view')).me.role,'Owner');
});

test('a member changes their own password and recovery code, on this device, with the current password',async t=>{
  const {alex,client} = await fixture(t);
  await alex.setup();
  const s = client();
  const joined = await alex.add(s);
  const tablet = client();
  await tablet.act('unlock',{...sam,device:'Tablet'});
  const make = scope => s.request('tokens',{name:scope,scope});
  const full = await make('full'), read = await make('read');
  const next = 'Sam has a new one';
  await s.act('password',{current:'not it',password:next},403);
  await s.act('password',{password:next},403);
  await s.act('password',{current:sam.password,password:'short'},400);
  await tablet.request('games');
  const r = await s.act('password',{current:sam.password,password:next,id:'someone else'});
  assert.equal(r.tokens_revoked,1);
  await s.request('games');
  await tablet.request('games',null,401);
  await alex.request('games');
  const names = (await s.request('tokens')).map(x=>x.name);
  assert.ok(names.includes('read') && !names.includes('full'), JSON.stringify([full,read].map(x=>x.name)));
  await client().act('unlock',sam,403);
  await tablet.act('unlock',{...sam,password:next});
  // the recovery code is not touched by a new password, and is replaced only on request
  await s.act('code',{current:sam.password},403);
  const {recovery} = await s.act('code',{current:next});
  assert.ok(recovery && recovery!==joined.recovery);
  await client().act('recover',{...sam,code:joined.recovery},403);
  const back = client();
  await back.act('recover',{...sam,code:recovery});
  await back.request('games');
  await s.request('games',null,401);
  await alex.act('view');
});

test('an archived library restores in a separate data folder without its old grants or anyone else’s games',async t=>{
  const {alex,client,restart,stop,dbFile,dir}=await fixture(t);
  await alex.setup();
  const s=client();
  const {me}=await alex.add(s);
  await alex.request('games',{title:'Owner game'});
  const game=await s.request('games',{title:'Sam game'});
  await s.request('sessions',{game_id:game.id,minutes:20});
  assert.deepEqual((await s.request('export')).games.map(g=>g.title),['Sam game']);
  assert.deepEqual((await alex.request('export')).games.map(g=>g.title),['Owner game']);
  await alex.act('archive',{id:me.id,current:owner.password});
  stop();
  const restored=path.join(path.dirname(dbFile),'restored','vestigo.db');
  fs.mkdirSync(path.dirname(restored));
  fs.copyFileSync(dbFile,restored);
  fs.cpSync(dir,restored+'.household',{recursive:true});
  await restart(restored);
  await s.act('unlock',sam,403);
  await alex.act('restore',{id:me.id});
  await s.request('games',null,401);
  const unlocked=await s.act('unlock',sam);
  assert.equal(unlocked.me.id,me.id);
  assert.equal((await s.request('games')).total_minutes,20);
  assert.deepEqual((await alex.request('export')).games.map(g=>g.title),['Owner game']);
});

test('a recommendation copies only a title. Co-op requires consent and can be saved just once', async t => {
  const {alex,client} = await fixture(t);
  await alex.setup();
  const s = client();
  const {me} = await alex.add(s);
  const game = await alex.request('games',{title:'Shared game'});
  await alex.request('games/'+game.id,{rating:8,notes:'Private rating notes'},200,{},'PATCH');
  const played = await alex.request('sessions',{game_id:game.id,minutes:45,note:'Private words'});
  const original=await alex.request('export');
  assert.equal(original.games[0].rating,8);
  assert.ok(JSON.stringify(original).includes('Private rating notes'));
  const share = {game:game.id,title:'Shared game'};
  const item = await alex.act('share',share);
  const visible=(await s.act('view')).sharedGames[0];
  assert.deepEqual(Object.keys(visible).sort(),['author','id','minutes','played','recipient','title']);
  assert.equal(visible.minutes,null);
  assert.equal(visible.played,null);
  await s.act('save',{offer:item.id});
  await alex.act('unshare',{offer:item.id});
  assert.equal((await s.request('games')).total,1);
  assert.equal((await s.request('games')).total_minutes,0);
  const copy=await s.request('export');
  assert.equal(copy.games[0].title,game.title);
  assert.ok(copy.games[0].rating==null);
  assert.ok(!JSON.stringify(copy).includes('Private words'));
  assert.ok(!JSON.stringify(copy).includes('Private rating notes'));
  const coop = {...share, recipient:me.id, session:played.id, minutes:45};
  await alex.act('share',{...coop,played:1},409);
  assert.deepEqual((await s.act('view')).sharedGames,[]);
  await s.act('decline',{offer:(await alex.act('share',coop)).id});
  assert.equal((await s.request('games')).total_minutes,0);
  const {id} = await alex.act('share',coop);
  await alex.act('share',coop,409);
  await s.act('save',{offer:id});
  await alex.act('share',coop,409);
  await s.act('save',{offer:id},404);
  assert.equal((await s.request('games')).total_minutes,45);
});

test('a response already being prepared is withheld when its device is revoked', async t=>{
  const {alex,client,root} = await fixture(t);
  await alex.setup();
  const second=client();
  await second.act('unlock',owner);
  let release, began;
  const waiting=new Promise(resolve=>{began=resolve;});
  root.router.get('/api/v1/test-late',async ()=>{
    began();
    await new Promise(resolve=>{ release=resolve; });
    return {private:'Only Alex'};
  });
  const request=second.request('test-late');
  await waiting;
  await alex.act('revoke',{device:second.id});
  release();
  await assert.rejects(request,/fetch failed|terminated/);
  await second.request('games',null,401);
});

test('console recovery works locally, rotates the recovery code and ends previous sessions',async t=>{
  const {alex,client,dbFile} = await fixture(t);
  const {recovery}=await alex.setup();
  const result=execFileSync(process.execPath,['src/household-recovery.js'],{
    env:{...process.env,VESTIGO_DB:dbFile},encoding:'utf8',
  });
  const code=result.match(/Recovery code ([A-Za-z0-9_-]+)/)?.[1];
  assert.ok(code && code!==recovery);
  const next=client();
  await next.act('recover',{...owner,code:recovery},403);
  await next.act('recover',{...owner,code});
  await alex.request('games',null,401);
  await next.request('auth/logout',{});
  await next.request('games',null,401);
  await client().act('recover',{...owner,code},403);
});

test('pairing • a changed member or a new owner ends outstanding approvals',async t=>{
  const {alex,client}=await fixture(t);
  const {me}=await alex.setup();
  const member=client(), child=client(), tablet=client();
  const {me:adult}=await alex.add(member);
  const {me:lee}=await alex.add(child,{...sam,name:'Lee'},'Child');
  const issue=async (who,id)=>{
    const {token,invitation}=await who.act('pair',{id});
    const {proof,code}=await tablet.act('accept',{token,device:'Games tablet'});
    await who.act('approve',{invitation,code});
    return proof;
  };
  const own=await issue(alex,me.id);
  // Joining a different profile in this browser replaces its signed-in device.
  await alex.add(alex,{...sam,name:'Jo'});
  await tablet.act('claim',{proof:own},410);
  await tablet.request('games',null,401);
  const original=client();
  await original.act('unlock',owner);
  assert.equal((await original.act('view')).invitations.length,0);
  const childPair=await issue(original,lee.id);
  await original.act('transfer',{id:adult.id,current:owner.password});
  await member.act('acceptOwner',{current:sam.password});
  await tablet.act('claim',{proof:childPair},410);
  await tablet.request('games',null,401);
  assert.equal((await member.act('view')).invitations.length,0);
  await original.act('pair',{id:lee.id},403);
  await member.act('pause',{id:lee.id});
  await member.act('pair',{id:lee.id},403);
  assert.equal((await member.act('view')).invitations.length,0);
});

test('pairing • a shared tablet stays shared and only a live device can finish pairing',async t=>{
  const {alex,client,dir}=await fixture(t);
  await alex.setup();
  const tablet=client();
  await alex.add(tablet);
  await tablet.act('privacy',{shared:true});
  await tablet.act('lock');
  const pair=async ()=>{
    const {token,invitation}=await alex.act('pair');
    const {proof,code}=await tablet.act('accept',{token,device:'Family tablet'});
    await alex.act('approve',{invitation,code});
    return proof;
  };
  const paired=await tablet.act('claim',{proof:await pair()});
  assert.equal(paired.shared,true);
  assert.equal((await tablet.act('view')).shared,true);
  await tablet.act('lock');
  const proof=await pair();
  const store=new DatabaseSync(path.join(dir,'members.db'));
  try { store.prepare('UPDATE devices SET expires=0 WHERE id=?').run(alex.id); }
  finally { store.close(); }
  await tablet.act('claim',{proof},410);
  await tablet.request('games',null,401);
});

test('same display name keeps distinct profiles and passwords. Household actions require a trusted request',async t=>{
  const {alex,client} = await fixture(t);
  const {me}=await alex.setup();
  const other=client();
  const {me:second}=await alex.add(other,{...sam,name:owner.name});
  assert.notEqual(me.id,second.id);
  assert.equal((await client().act('unlock',{...sam,name:owner.name})).me.id,second.id);
  await alex.request('household/view',{},403,{'x-vestigo-household':''});
  await alex.request('household/view',{},403,{origin:'https://example.org'});
  const stranger=client();
  for(let i=0;i<5;i++) await stranger.act('unlock',{name:'Alex',password:'wrong'},403);
  await stranger.act('unlock',owner,429);
});

test('signing in as yourself forgives your own wrong passwords, never the ones tried at someone else’s library',async t=>{
  const {alex,client} = await fixture(t);
  await alex.setup();
  await alex.add(client());
  const again=client();
  for(let i=0;i<4;i++) await again.act('unlock',{name:sam.name,password:'mistyped'},403);
  await again.act('unlock',sam);
  // one member's own sign-in between guesses at another's password
  for(let i=0;i<4;i++) await client().act('unlock',{name:owner.name,password:'guess '+i},403);
  await client().act('unlock',sam);
  await client().act('unlock',{name:owner.name,password:'guess 4'},403);
  t.mock.timers.enable({ apis:['Date'], now:Date.now() });
  assert.match((await client().act('unlock',owner,429)).error,/in a minute/);
  // the wait passes, and the next wrong one costs more
  t.mock.timers.tick(61000);
  await client().act('unlock',{name:owner.name,password:'guess 5'},403);
  assert.match((await client().act('unlock',owner,429)).error,/in 2 minutes/);
  t.mock.timers.tick(121000);
  await client().act('unlock',owner);
});

test('shared console play waits for a player and a private game, ignores replay, and keeps old assignments across restart',async t=>{
  const {alex,client,dir,restart}=await fixture(t);
  const {me:a}=await alex.setup();
  const s=client(), other=client();
  const {me:b}=await alex.add(s);
  await alex.add(other,{...sam,name:'Another'});
  const ga=await alex.request('games',{title:'Owner game'});
  const gb=await s.request('games',{title:'Sam game'});
  const view=async who=>(await who.act('view')).consoles;
  const base=Date.now()-3600000*6;
  const send=(state,minute)=>alex.request('homeassistant/device',{device:'plug',name:'Living room',state,at:base+minute*60000});
  const save=(play,game)=>({id:play.id,version:play.version,game:game.id,title:game.title});
  const totals=async (x,y)=>{
    assert.equal((await alex.request('games')).total_minutes,x);
    assert.equal((await s.request('games')).total_minutes,y);
  };
  await send('on',0);
  await send('off',45);
  const {sources:[source],plays:[first]}=await view(alex);
  assert.equal(first.player,null);
  assert.equal((await view(s)).plays.length,0);
  await totals(0,0);
  await alex.act('console-save',save(first,ga),409);
  await other.act('console-send',{...first,player:b.id},409);
  await alex.act('console-send',{...first,player:a.id});
  const [own]=(await view(alex)).plays;
  await alex.act('console-save',save(own,ga));
  await alex.act('console-save',save(own,ga),409);
  await send('on',0);
  await send('off',45);
  await totals(45,0);
  assert.equal((await view(alex)).plays.length,0);
  await alex.act('console-assign',{...source,player:a.id});
  // Advance the simulated household clock. No real sleep or outside provider.
  const approveTime=minute=>{
    const db=new DatabaseSync(path.join(dir,'members.db'));
    try { db.prepare('UPDATE consoles SET since=?').run(base+minute*60000); } finally { db.close(); }
  };
  approveTime(46);
  await send('on',60);
  await alex.act('console-assign',{...(await view(alex)).sources[0],player:b.id});
  await send('off',80);
  assert.equal((await view(alex)).plays[0].player,a.id);
  await send('on',90);
  await send('off',110);
  const offer=(await view(s)).sources[0];
  assert.equal(offer.proposed,b.id);
  await other.act('console-accept',offer,409);
  await s.act('console-accept',offer);
  await s.act('console-accept',offer,409);
  approveTime(120);
  await send('on',150);
  await restart();
  await send('off',170);
  await send('off',170);
  const [play]=(await view(s)).plays;
  assert.equal(play.player,b.id);
  assert.equal((await view(alex)).plays.filter(p=>!p.player).length,1);
  assert.equal((await view(other)).sources.length,0);
  await alex.act('console-save',save(play,ga),409);
  await s.act('console-save',save(play,ga),409);
  await totals(45,0);
  await s.act('console-save',save(play,gb));
  await totals(45,20);
  assert.equal(JSON.stringify(await alex.act('view')).includes(gb.title),false);
  await s.act('console-stop',(await view(s)).sources[0]);
  await send('on',190);
  await send('off',210);
  assert.equal((await view(s)).plays.length,0);
  assert.equal((await view(alex)).plays.filter(p=>!p.player).length,2);
  await totals(45,20);
});

test('two custom sources with overlapping IDs keep independent totals on replay',async t=>{
  const {alex,client,restart}=await fixture(t);
  const s=client();
  await alex.setup();
  await alex.add(s);
  const push=async (who,minutes,label)=>{
    const {id}=await who.request('accounts',{platform:'custom',name:label,config:{platform_label:label}});
    return ()=>who.request('accounts/'+id+'/report',{games:[{id:'100',title:'The same game',playtime_minutes:minutes}]});
  };
  const a=await push(alex,45,'Console A'), b=await push(s,20,'Console B');
  await a(); await b(); await restart(); await a(); await b();
  assert.equal((await alex.request('games')).total_minutes,45);
  assert.equal((await s.request('games')).total_minutes,20);
});

test('pause during a fetch invalidates the old job, even after immediate resume of the original library',async t=>{
  const {alex,client,root}=await fixture(t);
  const {me}=await alex.setup();
  const s=client();
  const joined=await alex.add(s);
  const {id}=await alex.request('accounts',{platform:'steam',config:{api_key:'sample',steam_id:'76561197960287930'},sync:false});
  localSteamFixture(t);
  const prior=providers.steam.fetchLibrary;
  t.after(()=>{providers.steam.fetchLibrary=prior;});
  let release;
  providers.steam.fetchLibrary=()=>new Promise(resolve=>{release=resolve;});
  const inflight=root.sync.sync(id);
  await alex.act('transfer',{id:joined.me.id,current:owner.password});
  await s.act('acceptOwner',{current:sam.password});
  await s.act('pause',{id:me.id});
  assert.equal(root.sync.closed,true);
  await s.request('games',{title:'Still active'});
  await s.act('resume',{id:me.id});
  release({items:[{extId:'1',title:'Stale game',playtimeMin:90}]});
  await assert.rejects(inflight,err=>err.superseded===true);
  await alex.request('games',null,401);
  await alex.act('unlock',owner);
  assert.equal((await alex.request('games')).total,0);
  assert.equal((await s.request('games')).total,1);
  const account=await alex.request('accounts',{platform:'custom',name:'Offline',config:{platform_label:'Console'}});
  await alex.request('accounts/'+account.id+'/report',{games:[{id:'1',title:'My own game',playtime_minutes:70}]});
  assert.equal((await alex.request('games')).total_minutes,70);
});

test('the same player resolved from two different sign-ins is rejected before importing',async t=>{
  const {alex,client,root}=await fixture(t);
  await alex.setup();
  const s=client();
  await alex.add(s);
  const connect=(who,n)=>who.request('accounts',{platform:'steam',config:{api_key:'sample',steam_id:n},sync:false});
  const a=await connect(alex,'76561197960287930');
  const b=await connect(s,'76561197960287931');
  localSteamFixture(t);
  const prior=providers.steam.fetchLibrary;
  t.after(()=>{providers.steam.fetchLibrary=prior;});
  providers.steam.fetchLibrary=async()=>({items:[{extId:'1',title:'Private import',playtimeMin:45}],state:{steamid64:'76561197960287930'}});
  await root.sync.sync(a.id);
  await s.request('accounts/'+b.id+'/sync',{wait:true},409);
  assert.equal((await s.request('games')).total,0);
  assert.equal((await alex.request('games')).total_minutes,45);
});

test('an invitation cut short while its library was being made can be accepted again', async t => {
  const {alex, client, restart, dir} = await fixture(t);
  await alex.setup();
  const pending = () => {
    const members = new DatabaseSync(path.join(dir, 'members.db'), { readOnly:true });
    try { return members.prepare("SELECT id FROM members WHERE state='pending'").get().id; } finally { members.close(); }
  };
  // the folder alone
  const first = await alex.act('add', { name:'Sam', color:1, role:'Member' });
  fs.mkdirSync(path.join(dir, pending()));
  await client().act('accept', { token:first.token, password:sam.password, device:sam.device });
  // the library made and marked as theirs, and the power gone before the directory said so
  const second = await alex.act('add', { name:'Robin', color:2, role:'Member' });
  const id = pending();
  const members = new DatabaseSync(path.join(dir, 'members.db'));
  members.exec(`CREATE TRIGGER cut BEFORE UPDATE OF state ON members WHEN NEW.id='${id}' BEGIN SELECT RAISE(ABORT,'cut'); END`);
  await client().act('accept', { token:second.token, password:'Robin plays here', device:'Phone' }, 500);
  assert.ok(fs.statSync(path.join(dir, id, 'library.db')).size > 0);
  members.exec('DROP TRIGGER cut');
  members.close();
  await restart();
  const robin = client();
  await robin.act('accept', { token:second.token, password:'Robin plays here', device:'Phone' });
  assert.equal((await robin.request('games')).total, 0);
  await restart();
  assert.equal((await robin.request('auth/status')).household.me.name, 'Robin');
});

test('the member directory carries a version, and one from a newer Vestigo is left alone', async t => {
  const {alex, restart, stop, dir} = await fixture(t);
  await alex.setup();
  const file = path.join(dir, 'members.db');
  const version = set => {
    const members = new DatabaseSync(file);
    try {
      if (set !== undefined) members.exec('PRAGMA user_version=' + set);
      return members.prepare('PRAGMA user_version').get().user_version;
    } finally { members.close(); }
  };
  assert.equal(version(), 1);
  stop();
  version(0); // one made before it had a version
  await restart();
  assert.equal(version(), 1);
  stop();
  version(2);
  await assert.rejects(restart(), /newer Vestigo/);
  assert.equal(version(), 2);
  version(1);
  await restart();
});

test('a change waits for the recovery command instead of failing', async t => {
  const {alex, dir} = await fixture(t);
  await alex.setup();
  const started = new Int32Array(new SharedArrayBuffer(4));
  const other = new Worker(`
    const { workerData: { file, started } } = require('node:worker_threads');
    const { DatabaseSync } = require('node:sqlite');
    const members = new DatabaseSync(file);
    members.exec('BEGIN IMMEDIATE');
    Atomics.store(started, 0, 1); Atomics.notify(started, 0);
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300);
    members.exec('COMMIT');
    members.close();`, { eval:true, workerData:{ file:path.join(dir, 'members.db'), started } });
  const done = new Promise(resolve => other.once('exit', resolve));
  Atomics.wait(started, 0, 0, 5000);
  await alex.act('add', { name:'Sam', color:1, role:'Member' });
  await done;
});

test('an invitation is scoped to one installation even with the same household and member names', async t=>{
  const a = await fixture(t), b = await fixture(t);
  await a.alex.setup();
  await b.alex.setup();
  const invite = {name:'Lee',role:'Child',color:2};
  const links = await Promise.all([a.alex.act('add',invite), b.alex.act('add',invite)]);
  for (const [i,server] of [a,b].entries()){
    const lee=server.client();
    await lee.act('inspect',{token:links[1-i].token},410);
    await lee.act('accept',{token:links[1-i].token,password:sam.password},410);
    const result=await lee.act('accept',{token:links[i].token,password:sam.password});
    assert.equal(result.me.id,links[i].member.id);
    assert.equal(result.me.role,'Child');
    await server.client().act('accept',{token:links[i].token,password:sam.password},410);
  }
});

test('a pending response from the outgoing library is withheld after a switch, even once another person unlocks', {timeout:15000},async t=>{
  const {alex,client,root} = await fixture(t);
  await alex.setup();
  const phone = client();
  await alex.add(phone);
  await phone.request('games',{title:'Only Sam'});
  await alex.request('games',{title:'Only Alex'});
  let release, began;
  const waiting=new Promise(resolve=>{began=resolve;});
  const hold=new Promise(resolve=>{release=resolve;});
  root.router.get('/api/v1/test-late',async ()=>{
    began();
    await hold;
    return {private:'Only Alex'};
  });
  const old=alex.id;
  const request=assert.rejects(alex.request('test-late'),/fetch failed|terminated/);
  await waiting;
  try {
    await alex.act('switch');
    await alex.act('unlock',sam);
  } finally { release(); }
  await request;
  await alex.request('games',null,401,{'x-vestigo-device':old});
  assert.deepEqual((await alex.request('games')).items.map(g=>g.title),['Only Sam']);
});

test('the only owner cannot be removed, and transfer preserves both histories across restart',async t=>{
  const {alex,client,restart} = await fixture(t);
  const {me}=await alex.setup();
  const s=client();
  const joined=await alex.add(s);
  const histories=[[alex,45,'Only Alex','Only Sam'],[s,20,'Only Sam','Only Alex']];
  for(const [user,minutes,title] of histories){
    const game=await user.request('games',{title});
    await user.request('sessions',{game_id:game.id,minutes,note:title});
  }
  await alex.act('archive',{id:me.id,current:owner.password},403);
  await alex.act('transfer',{id:joined.me.id,current:owner.password});
  assert.equal((await alex.act('view')).me.role,'Owner');
  await s.act('acceptOwner',{current:sam.password});
  await s.act('archive',{id:joined.me.id,current:sam.password},403);
  await alex.act('archive',{id:joined.me.id,current:owner.password},403);
  await s.act('acceptOwner',{current:sam.password},403);
  await restart();
  const view=await s.act('view');
  assert.deepEqual(view.members.filter(m=>m.role==='Owner').map(m=>m.id),[joined.me.id]);
  assert.equal((await alex.act('view')).me.role,'Member');
  for(const [user,minutes,title,other] of histories){
    const games=await user.request('games');
    assert.equal(games.total_minutes,minutes);
    assert.deepEqual(games.items.map(g=>g.title),[title]);
    const data=JSON.stringify(await user.request('export'));
    assert.ok(data.includes(title));
    assert.ok(!data.includes(other));
  }
});

const copiesIn = folder => fs.readdirSync(folder).filter(f => f.startsWith('vestigo-household-')).sort();

test('the member directory is copied with the library’s backups and when members change, and never through the API', async t => {
  const {alex, client, dbFile, dir, root} = await fixture(t);
  const backups = path.join(path.dirname(dbFile), 'backups');
  root.backups.run();
  assert.deepEqual(copiesIn(backups), [], 'no household yet');
  await alex.setup();
  assert.equal(copiesIn(backups).length, 1);
  await alex.add(client());
  assert.equal(copiesIn(backups).length, 2);
  const newest = path.join(backups, copiesIn(backups).at(-1));
  assert.equal(fs.statSync(newest).mode & 0o077, 0);
  const copy = new DatabaseSync(newest, { readOnly:true });
  try { assert.deepEqual(copy.prepare('SELECT name,state FROM members ORDER BY rowid').all().map(m => m.name+' '+m.state), ['Alex active','Sam active']); } finally { copy.close(); }

  root.settings.set({ backup_keep:3 });
  for (let i = 0; i < 3; i++) root.backups.run();
  await root.backups.runAsync();
  assert.equal(copiesIn(backups).length, 3);
  assert.doesNotMatch(JSON.stringify(await alex.request('backups')), /vestigo-household-/);
  await alex.request('backups/'+copiesIn(backups)[0], null, 404);

  // a copy that can't be made stops nothing, and costs no older copy
  const before = copiesIn(backups);
  fs.renameSync(backups, backups+'-away');
  fs.writeFileSync(backups, 'in the way');
  const { members } = await alex.act('view');
  await alex.act('pause', { id:members.find(m => m.name === 'Sam').id });
  fs.unlinkSync(backups);
  fs.renameSync(backups+'-away', backups);
  assert.deepEqual(copiesIn(backups), before);
  assert.ok(fs.existsSync(path.join(dir, 'members.db')));
});

test('a lost or damaged member directory comes back from the newest copy, and everyone signs in again', async t => {
  const {alex, client, restart, stop, dir, dbFile} = await fixture(t);
  const backups = path.join(path.dirname(dbFile), 'backups'), file = path.join(dir, 'members.db');
  await alex.setup();
  await alex.request('games', { title:'Kept Game' });
  const phone = client();
  await alex.add(phone);
  await phone.request('games', { title:'Only Sam' });
  const invite = await alex.act('add', { name:'Robin', color:2, role:'Member' });
  const unlocked = async () => {
    await phone.request('games', null, 401);
    await client().act('inspect', { token:invite.token }, 410);
    await alex.act('unlock', { name:'Alex', password:owner.password });
    await phone.act('unlock', sam);
    assert.equal((await alex.request('games')).total, 1);
    assert.equal((await phone.request('games')).items[0].title, 'Only Sam');
  };

  stop();
  fs.unlinkSync(file);
  await restart();
  await unlocked();

  // the newest copy unreadable: the one before it. The damaged directory is kept
  stop();
  fs.writeFileSync(file, 'not a database at all, and long enough to be read as one'.repeat(20));
  fs.writeFileSync(path.join(backups, copiesIn(backups).at(-1).replace(/\d{4}-\d{2}-\d{2}/, '2001-01-01')), 'older, never reached');
  const now = new Date(), pad = n => String(n).padStart(2, '0');
  const today = [now.getFullYear(), pad(now.getMonth()+1), pad(now.getDate())].join('-');
  const prefix = copiesIn(backups).at(-1).slice(0, 'vestigo-household-12345678-'.length);
  fs.writeFileSync(path.join(backups, `${prefix}${today}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}_000009.db`), 'cut short');
  await restart();
  await unlocked();
  assert.equal(fs.readdirSync(dir).filter(f => f.startsWith('members.db.damaged-')).length, 1);
  assert.deepEqual(fs.readdirSync(dir).filter(f => f.endsWith('.partial')), []);
});

test('only the household’s own copy is used, and one from a newer Vestigo is not passed over for an older one', async t => {
  const a = await fixture(t), b = await fixture(t);
  await a.alex.setup();
  await b.alex.setup();
  const folder = f => path.join(path.dirname(f.dbFile), 'backups');
  const [mine] = copiesIn(folder(a)), [theirs] = copiesIn(folder(b));
  const kept = fs.readFileSync(path.join(folder(a), mine));
  a.stop();
  fs.unlinkSync(path.join(a.dir, 'members.db'));
  fs.unlinkSync(path.join(folder(a), mine));
  // another household's, under its own name and then under this one's
  fs.copyFileSync(path.join(folder(b), theirs), path.join(folder(a), theirs));
  fs.copyFileSync(path.join(folder(b), theirs), path.join(folder(a), mine));
  await assert.rejects(a.restart(), /Household unavailable/);
  assert.ok(!fs.existsSync(path.join(a.dir, 'members.db')));

  fs.writeFileSync(path.join(folder(a), mine), kept);
  const later = path.join(folder(a), mine.replace('.db', '_000001.db'));
  fs.writeFileSync(later, kept);
  const newer = new DatabaseSync(later);
  newer.exec('PRAGMA user_version=2');
  newer.close();
  await assert.rejects(a.restart(), /Household unavailable/);
  fs.unlinkSync(later);
  await a.restart();
  await a.alex.act('unlock', { name:'Alex', password:owner.password });
});

/** Everything goes to another disk while `run` does its work. */
async function onDisk(folder, run) {
  process.env.VESTIGO_BACKUP_DIR = folder;
  try { return await run(); } finally { delete process.env.VESTIGO_BACKUP_DIR; }
}

test('the copy before an upgrade of a member’s library goes to a folder of their own, also with a backup folder set', async t => {
  const {alex, client, restart, stop, dir} = await fixture(t);
  await alex.setup();
  const { me } = await alex.add(client());
  const upgrades = folder => fs.existsSync(folder) ? fs.readdirSync(folder).filter(f => /before-v/.test(f)).length : 0;
  const older = () => {
    stop();
    const library = new DatabaseSync(path.join(dir, me.id, 'library.db'));
    library.exec('PRAGMA user_version=' + (SCHEMA_VERSION-1));
    library.close();
  };
  const own = path.join(dir, me.id, 'backups'), shared = path.join(dir, '..', 'shared');
  older();
  await restart();
  assert.equal(upgrades(own), 1);
  older();
  await onDisk(shared, restart);
  assert.equal(upgrades(own), 1);
  assert.equal(upgrades(path.join(shared, 'household', me.id)), 1);
  assert.equal(upgrades(shared), 0);
});

test('members’ backups go to the chosen backup folder, seen by nobody else, and bring a lost household back', async t => {
  const {alex, client, restart, stop, dir} = await fixture(t);
  const shared = path.join(dir, '..', 'shared');
  await onDisk(shared, restart);
  await alex.setup();
  const phone = client();
  const { me } = await onDisk(shared, () => alex.add(phone));
  await phone.request('games', { title:'Only Sam' });
  const saved = await phone.request('backups', {});
  const own = path.join(shared, 'household', me.id);
  assert.deepEqual(fs.readdirSync(own), [saved.name]);
  assert.ok(!fs.existsSync(path.join(dir, me.id, 'backups')));
  assert.match(JSON.stringify(await phone.request('backups')), new RegExp(saved.name));
  assert.doesNotMatch(JSON.stringify(await alex.request('backups')), new RegExp(saved.name));
  await alex.request('backups/'+saved.name, null, 404);

  // the household's folder gone: the list comes back by itself, the library from its backup as HOUSEHOLDS.md says
  stop();
  fs.rmSync(dir, { recursive:true });
  await onDisk(shared, restart);
  await alex.act('unlock', { name:'Alex', password:owner.password });
  await phone.act('unlock', sam, 503);
  stop();
  fs.mkdirSync(path.join(dir, me.id));
  const packed = fs.readFileSync(path.join(own, saved.name));
  fs.writeFileSync(path.join(dir, me.id, 'library.db'), saved.name.endsWith('.gz') ? gunzipSync(packed) : packed);
  await onDisk(shared, restart);
  await phone.act('unlock', sam);
  assert.equal((await phone.request('games')).items[0].title, 'Only Sam');
});

test('a blocked upgrade copy closes only that member until the private backup path is repaired', async t => {
  const {alex, client, restart, stop, dir} = await fixture(t);
  await alex.setup();
  const phone = client();
  const {me} = await alex.add(phone);
  const game = await phone.request('games', {title:'Guest only'});
  await phone.request('sessions', {game_id:game.id, minutes:20, note:'Keep private'});
  const original = await alex.request('games', {title:'Owner only'});
  await alex.request('sessions', {game_id:original.id, minutes:45});
  stop();
  const file = path.join(dir, me.id, 'library.db');
  const shared = path.join(dir, '..', 'shared');
  const slot = path.join(shared, 'household', me.id);
  const db = new DatabaseSync(file);
  db.exec('PRAGMA user_version=' + (SCHEMA_VERSION - 1));
  db.close();
  const before = fs.readFileSync(file);
  fs.mkdirSync(path.dirname(slot), {recursive:true});
  fs.writeFileSync(slot, 'blocked');
  await onDisk(shared, async () => {
    await restart();
    await phone.request('games', null, 503);
    assert.equal((await phone.request('auth/status')).household.unavailable, true);
    assert.equal((await alex.request('games')).total_minutes, 45);
    assert.deepEqual(fs.readFileSync(file), before);
    assert.equal(fs.readdirSync(shared).some(f => f.includes('before-v')), false);
    stop();
    fs.unlinkSync(slot);
    await restart();
    assert.equal((await phone.request('games')).total_minutes, 20);
    assert.equal((await alex.request('games')).total_minutes, 45);
    const copies = fs.readdirSync(slot).filter(f => f.includes('before-v'));
    assert.equal(copies.length, 1);
    const copy = new DatabaseSync(path.join(slot, copies[0]), {readOnly:true});
    try {
      assert.equal(copy.prepare('PRAGMA user_version').get().user_version, SCHEMA_VERSION - 1);
      assert.equal(copy.prepare('SELECT title FROM games').get().title, 'Guest only');
    } finally { copy.close(); }
  });
});

test('an MCP key reads the library of the member who made it, until it or the member goes', async t => {
  const {alex, client} = await fixture(t);
  await alex.setup();
  await alex.request('games',{title:'Blue Prince'});
  const s = client(), kid = client();
  const {id} = (await alex.add(s)).me;
  await alex.add(kid,{name:'Kit',password:'Kit plays too',device:'Tablet'},'Child');
  await s.request('games',{title:'Tunic'});
  const key = async who => (await who.request('tokens',{name:'MCP',scope:'mcp'})).token;
  const a = await key(alex), b = await key(s);
  await kid.request('tokens',{name:'MCP',scope:'mcp'},403);
  const ask = async (token, more = {}) => {
    const r = await alex.request('../../mcp',{jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'search_games',arguments:{}}},undefined,{...(token?{authorization:'Bearer '+token}:{}),...more}).catch(e=>e);
    return r;
  };
  const titles = async token => JSON.parse((await ask(token)).result.content[0].text).games.map(g=>g.title);
  assert.deepEqual(await titles(a),['Blue Prince']);
  assert.deepEqual(await titles(b),['Tunic']);
  // a signed-in browser is no key, and neither is a wrong one beside it
  const refused = async token => assert.match(String(await ask(token)),/401 !== 200|Access unavailable/);
  await refused(null);
  await refused('vg_nobody');
  await alex.act('archive',{id,current:owner.password});
  await refused(b);
  assert.deepEqual(await titles(a),['Blue Prince']);
});

test('a password on the proxy in front does not lock a household out. A key still never falls back to a cookie', async t => {
  const {alex, client} = await fixture(t);
  const proxy = { authorization:'Basic ' + Buffer.from('door:open').toString('base64') };
  const other = client();
  await alex.request('auth/login', { password:owner.current }, 200, proxy);
  const made = await alex.request('household/setup', owner, 200, proxy);
  if (made.device) alex.id = made.device;
  assert.ok((await alex.request('auth/status', null, 200, proxy)).household);
  await alex.request('games', { title:'Behind The Door' }, 200, proxy);
  assert.equal((await alex.request('games', null, 200, proxy)).total, 1);
  await other.request('games', null, 401, proxy);
  // a key, right or wrong, is all that request is judged by
  await alex.request('games', null, 401, { authorization:'Bearer wrong' });
  await alex.request('games', null, 401, { ...proxy, 'x-api-key':'wrong' });
  await alex.request('household/view', {}, 403, { authorization:'Bearer wrong' });
});

test('a member whose data folder is missing can still be paused, and their old keys do not return with it', async t => {
  const {alex, client, restart, stop, dir} = await fixture(t);
  await alex.setup();
  const phone = client();
  const {me} = await alex.add(phone);
  const {token} = await phone.request('tokens', {name:'Script', scope:'full'});
  const key = {authorization:'Bearer '+token};
  await client().request('games', null, 200, key);
  stop();
  const folder = path.join(dir, me.id), away = folder + '-away';
  fs.renameSync(folder, away);
  await restart();
  await alex.act('pause', {id:me.id});
  assert.equal((await alex.act('view')).members.find(m => m.id === me.id).state, 'paused');
  await alex.act('resume', {id:me.id}, 503);
  await alex.act('archive', {id:me.id, current:owner.password});
  await phone.request('games', null, 401);
  fs.renameSync(away, folder);
  await alex.act('restore', {id:me.id});
  await client().request('games', null, 401, key);
  await phone.request('games', null, 401);
  await phone.act('unlock', sam);
  await phone.request('games');
});

test('a title shared twice with the same people is listed once', async t => {
  const {alex, client} = await fixture(t);
  await alex.setup();
  const phone = client(), tablet = client();
  await alex.add(phone);
  const {me:kid} = await alex.add(tablet, {name:'Robin', password:'Robin plays here', device:'Tablet'}, 'Child');
  const game = await alex.request('games', {title:'Tunic'});
  const all = {game:game.id, title:'Tunic'}, child = {...all, recipient:kid.id};
  assert.equal((await alex.act('share', all)).id, (await alex.act('share', all)).id);
  assert.equal((await alex.act('share', child)).id, (await alex.act('share', child)).id);
  const phoneGame = await phone.request('games', {title:'Tunic'});
  const other = await phone.act('share', {game:phoneGame.id, title:'Tunic'});
  const offers = (await alex.act('view')).sharedGames;
  assert.equal(offers.length, 3, 'one for everybody, one for the child, and the other member’s own');
  assert.ok(offers.some(o => o.id === other.id));
});

test('a read-only key reads the metrics of its own library, as it does without a household', async t => {
  const {alex, base, client} = await fixture(t);
  await alex.setup();
  const phone = client();
  await alex.add(phone);
  const metrics = async token => {
    const r = await fetch(new URL('/metrics', base()), {headers:{authorization:'Bearer '+token}});
    return [r.status, await r.text()];
  };
  const game = await phone.request('games', {title:'Tunic'});
  await phone.request('sessions', {game_id:game.id, minutes:33});
  const {token} = await phone.request('tokens', {name:'Dashboard', scope:'read'});
  const [status, text] = await metrics(token);
  assert.equal(status, 200);
  assert.match(text, /^vestigo_playtime_minutes_total 33$/m);
  const calendar = await phone.request('tokens', {name:'Calendar', scope:'calendar'});
  assert.notEqual((await metrics(calendar.token))[0], 200);
});

test('Remember old games keeps a separate draft for each household member through restart',async t=>{
  const {alex,client,restart}=await fixture(t);
  await alex.setup();
  const guest=client();
  await alex.add(guest);
  const path='librarian/remember-draft';
  const original=await alex.request(path);
  const other=await guest.request(path);
  assert.notEqual(original.revision,other.revision);
  const data={v:1,route:{ids:['gba']},platform:'gba',picks:[],maybes:['gba:Golden Sun']};
  const saved=await alex.request(path,{revision:original.revision,data});
  await guest.request(path,{revision:saved.revision,data:null},409);
  assert.deepEqual(await guest.request(path),other);
  await guest.request(path,{revision:other.revision,data:{...data,maybes:['gba:Advance Wars']}});
  await restart();
  assert.deepEqual((await alex.request(path)).data.maybes,['gba:Golden Sun']);
  assert.deepEqual((await guest.request(path)).data.maybes,['gba:Advance Wars']);
  assert.equal((await alex.request('games')).total,0);
  assert.equal((await guest.request('games')).total,0);
});

test('a repeated unlock replaces only this member’s locked record on this screen', async t => {
  const {alex,client,dir,restart}=await fixture(t);
  const {me}=await alex.setup();
  const other=client(), phone=client();
  await alex.add(other);
  await phone.act('unlock',owner);
  const records=()=>{
    const db=new DatabaseSync(path.join(dir,'members.db'),{readOnly:true});
    try { return db.prepare('SELECT member,token IS NULL locked FROM devices').all(); }
    finally { db.close(); }
  };
  await alex.act('switch');
  await alex.act('unlock',sam);
  await alex.act('lock');
  await restart();
  assert.equal((await alex.request('auth/status')).household.people.length,2);
  for(let i=0;i<4;i++) {
    await alex.act('unlock',owner);
    assert.equal(records().filter(r=>r.member===me.id).length,2);
    assert.equal(records().filter(r=>r.member!==me.id && r.locked).length,1);
    await alex.act('lock');
  }
  await alex.act('unlock',sam);
  assert.equal(records().length,4);
  assert.equal((await phone.request('auth/status')).household.me.name,'Alex');
  assert.equal((await other.request('auth/status')).household.me.name,'Sam');
  await alex.act('privacy',{shared:false});
  await alex.act('lock');
  assert.deepEqual((await alex.request('auth/status')).household.people,[]);
});
