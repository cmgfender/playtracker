import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createApp } from '../src/server.js';

const owner = { household:'The Back Row', name:'Alex', password:'Alex reads here', current:'Example server', device:'Shared tablet' };
const sam = { name:'Sam', password:'Sam plays here', device:'Phone' };
const quiet = { info(){}, warn(){}, error(){} };
async function fixture(t) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'vg-family-'));
  const dbFile = path.join(folder, 'vestigo.db');
  const dir = dbFile + '.household';
  let app, base;
  async function restart(file = dbFile) {
    app?.close();
    app = createApp({ dbFile:file, password:owner.current, scheduler:false, log:quiet });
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
  return { alex:client(), client, restart, stop:()=>app.close(), dir, dbFile, root:app.app };
}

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
  const played = await alex.request('sessions',{game_id:game.id,minutes:45,note:'Private words'});
  const share = {game:game.id,title:'Shared game'};
  const item = await alex.act('share',share);
  assert.equal(JSON.stringify(await s.act('view')).includes('Private words'),false);
  await s.act('save',{offer:item.id});
  await alex.act('unshare',{offer:item.id});
  assert.equal((await s.request('games')).total,1);
  assert.equal((await s.request('games')).total_minutes,0);
  const coop = {...share, recipient:me.id, session:played.id, minutes:45};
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
