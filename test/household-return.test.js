// Drive the real household page with a controllable clock and delayed browser replies.
import test from 'node:test';
import assert from 'node:assert/strict';

async function page(t, mode) {
  const events={}, calls=[], saved=new Map();
  const card={focus(){},setAttribute(){},removeAttribute(){},classList:{add(){},remove(){}},style:{},
    querySelector(){return card;},append(){},replaceChildren(){}};
  let time=1000000, reloads=0;
  const history={state:null,replaceState(next){this.state=next;}};
  const storage={getItem:k=>saved.get(k),setItem:(k,v)=>saved.set(k,v),removeItem:k=>saved.delete(k)};
  const active={authenticated:true,auth_enabled:true,household:{shared:true,me:{name:'Rae',role:'Member',id:'r'},device:'phone',people:[]}};
  const locked={authenticated:false,auth_enabled:true,household:{shared:false,me:null,people:[]}};
  const globals={window:{addEventListener(){}},location:{host:'example.test',reload(){reloads++;}},history,
    document:{title:'Library',body:card,querySelector:q=>q==='#hh-retry'?null:card,createElement:()=>card,hidden:false,addEventListener:(k,v)=>{events[k]=v;}},
    sessionStorage:storage,localStorage:storage,setInterval(){},
    FormData:class extends Map {constructor(){super([['name','Rae'],['password','example input']]);}},
    fetch:async url=>{
      const path=url.split('/').pop();
      calls.push(path);
      if(path==='unlock' && mode==='lost') throw new Error('lost reply');
      if(path==='status') time+=4000;
      const result=path==='status'?active:path==='lock'?{ok:true}:active.household;
      return Response.json(result,{headers:{'X-Vestigo-Household':'1'}});
    }};
  for(const [key,value] of Object.entries(globals)) {
    const old=Object.getOwnPropertyDescriptor(globalThis,key);
    Object.defineProperty(globalThis,key,{configurable:true,writable:true,value});
    t.after(()=>{ if(old) Object.defineProperty(globalThis,key,old); else delete globalThis[key]; });
  }
  t.mock.method(Date,'now',()=>time);
  const {startHousehold}=await import('../public/household.js?return='+mode);
  return {calls,card,history,active,locked,startHousehold,reloads:()=>reloads,
    async submit(){card.onsubmit({preventDefault(){},target:card});await new Promise(r=>setImmediate(r));},
    async away(ms){document.hidden=true; events.visibilitychange();time+=ms;document.hidden=false;events.visibilitychange();await new Promise(r=>setImmediate(r));}};
}

test('return after 58 seconds does not count four seconds of waiting for the server as background time',async t=>{
  const p=await page(t,'return');
  p.startHousehold(p.active);
  await p.away(58000);
  assert.deepEqual(p.calls,['status']);
  assert.equal(document.body.style.visibility,'');
  await p.away(60000);
  assert.deepEqual(p.calls,['status','lock']);
  assert.equal(p.reloads(),1);
});

test('a lost unlock response checks the current visit without submitting a password twice',async t=>{
  const p=await page(t,'lost');
  p.startHousehold(p.locked);
  await p.submit();
  assert.deepEqual(p.calls,['unlock','status']);
  assert.equal(p.reloads(),1);
});

test('a confirmed unlock followed by a signed-out reload explains the missing session once',async t=>{
  const p=await page(t,'cookie');
  p.startHousehold(p.locked);
  await p.submit();
  assert.deepEqual(p.calls,['unlock']);
  assert.equal(p.reloads(),1);
  const reload=await page(t,'reload');
  reload.history.state=p.history.state;
  reload.startHousehold(reload.locked);
  assert.match(reload.card.textContent || '',/cookies/i);
  assert.equal(reload.history.state,null);
});

for (const [label,change] of [
  ['the owner transferred the household',st=>{st.household.me.role='Member';}],
  ['the reply no longer confirms the member',st=>{st.household.me=null;}],
  ['the reply names a different member',st=>{st.household.me.id='new';}],
  ['the status reports a signed-out session',st=>{st.authenticated=false;}],
]) test('on return, retire the old household screen when '+label,async t=>{
  const p=await page(t,encodeURIComponent(label));
  p.active.household.me.role='Owner';
  p.startHousehold(structuredClone(p.active));
  change(p.active);
  await p.away(2000);
  assert.equal(p.reloads(),1);
  assert.deepEqual(p.calls,['status']);
  assert.equal(document.body.style.visibility,'hidden');
});

test('a late status reply from the previous visit cannot restore a covered screen',async t=>{
  const p=await page(t,'overlap');
  p.startHousehold(structuredClone(p.active));
  const reads=[];
  globalThis.fetch=async()=>new Promise(resolve=>reads.push(st=>resolve(Response.json(st,{headers:{'X-Vestigo-Household':'1'}}))));
  await p.away(1000);
  await p.away(1000);
  assert.equal(reads.length,2);
  reads[0](p.active);
  await new Promise(r=>setImmediate(r));
  assert.equal(document.body.style.visibility,'hidden');
  reads[1](p.locked);
  await new Promise(r=>setImmediate(r));
  assert.equal(p.reloads(),1);
});
