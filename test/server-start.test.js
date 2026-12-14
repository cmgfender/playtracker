import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Run the actual client against disposable network, DOM and IndexedDB stand-ins.
// Recreating a client keeps the persistent stores and discards page state.
const src = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
function client({ send, db = new Map(), storage = new Map(), mode = 'server' }) {
  const chunk = (a, b) => src.slice(src.indexOf(a), src.indexOf(b, src.indexOf(a)));
  const apiSource = chunk('export async function api(', '/** A tap the iPhone app').replace('export ', '');
  const bootSource = chunk('let themeWatch = false;', '// offline support needs');
  const main = { innerHTML: '' }, calls = [];
  const fetch = async (url, opts) => {
    const path = url.replace('/api/v1', '');
    calls.push(path);
    const reply = await send(path, opts);
    return new Response(JSON.stringify(reply.body ?? {}), { status: reply.status || 200 });
  };
  const store = {
    getItem: k => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, String(v)), removeItem: k => storage.delete(k),
  };
  const request = value => {
    const r = { result: value };
    queueMicrotask(() => r.onsuccess?.());
    return r;
  };
  const answers = { get: k => request(db.get(k)), put: (v,k) => db.set(k,v), clear: () => db.clear() };
  const indexedDB = { open: () => request({ transaction: () => ({ objectStore: () => answers }) }) };
  const body = [
    "const fail = e => {throw e;}, state = {}, $ = () => main, render = () => { main.innerHTML = 'login'; };",
    "const setOffline = t => { state.offline = t; }, setTitle = () => {}, applyTheme = () => {}, matchMedia = () => ({addEventListener() {}});",
    "const sessionStorage = localStorage, current = () => '/', route = () => { main.innerHTML = 'library'; };",
    'const watchSync = () => {}, refreshYear = () => {}, refreshDupeBadge = () => {};',
    'const document = {documentElement:{classList:{toggle() {}}}};',
    apiSource, bootSource, 'return {api, boot, state};',
  ].join('\n');
  const run = new Function('window','fetch','indexedDB','localStorage','main',body);
  return { ...run({vestigoApp:{mode}},fetch,indexedDB,store,main), main, calls };
}
const allowed = { body: { auth_enabled:true, authenticated:true } };
const offline = () => { throw new Error('offline'); };
const ok = path => path === '/auth/status' ? allowed : {body:{ok:true}};
const tick = () => new Promise(resolve => setImmediate(resolve));

test('startup without an auth answer does not assume sign-in or start library requests', async () => {
  for (const send of [offline, () => ({ status:503 }), () => ({ body:{} })]) {
    const c = client({send});
    await c.boot();
    assert.ok(c.calls.every(p => p === '/auth/status'));
    assert.match(c.main.innerHTML, /Try again/);
  }
});

test('an authenticated offline launch works until logout, even with a late in-flight read', async () => {
  const stores = {db:new Map(), storage:new Map()};
  let finish;
  const c = client({...stores, send:path => path === '/late' ? new Promise(r => {finish=r;}) : ok(path)});
  await c.boot();
  await tick();
  const cold = client({...stores,send:offline});
  await cold.boot();
  assert.equal(cold.main.innerHTML, 'library');
  const late = c.api('/late');
  await c.api('/auth/logout',{method:'POST'});
  finish({body:{old:true}});
  await late.catch(()=>{});
  await tick();
  const again = client({...stores,send:offline});
  await again.boot();
  assert.notEqual(again.main.innerHTML, 'library');
  assert.ok(!again.calls.includes('/settings'));
  assert.ok(!stores.db.has('/late'));
});

test('401 ends offline access and an unsuccessful logout does not claim success', async () => {
  for (const expired of [false,true]) {
    const stores = {db:new Map(), storage:new Map()};
    const c = client({...stores,send:p => p === '/restricted' ? {status:401} : p === '/auth/logout' ? {status:503} : ok(p)});
    await c.boot();
    await tick();
    await assert.rejects(c.api(expired ? '/restricted' : '/auth/logout', {method:'POST'}));
    await tick();
    const reopened = client({...stores,send:offline});
    await reopened.boot();
    assert.equal(reopened.main.innerHTML === 'library', !expired);
  }
});

test('retry checks live status and never submits the password again', async () => {
  let down = true;
  const c = client({ send: p => down ? offline() : ok(p) });
  await c.boot({afterLogin:true});
  assert.match(c.main.innerHTML, /Try again/);
  down = false;
  c.main.onclick();
  await tick();
  assert.equal(c.main.innerHTML, 'library');
  assert.equal(c.calls.filter(p => p === '/auth/status').length, 2);
  assert.ok(!c.calls.includes('/auth/login'));
});

test('a denied status or logout hides cached data even when clearing IndexedDB fails', async () => {
  for (const denied of [true,false]) {
    const stores = {db:new Map(), storage:new Map()};
    stores.db.clear = () => {throw new Error('unavailable');};
    const c = client({...stores, send:ok});
    await c.boot();
    await tick();
    if (!denied) await c.api('/auth/logout', {method:'POST'});
    else await client({...stores,send:()=>({body:{authenticated:false,auth_enabled:true}})}).boot();
    const next = client({...stores,send:offline});
    await next.boot();
    assert.notEqual(next.main.innerHTML, 'library');
    assert.ok(!next.calls.includes('/settings'));
  }
});

test('a previously saved answer cannot establish a new login', async () => {
  const stores = {db:new Map(), storage:new Map()};
  await client({...stores,send:ok}).boot();
  await tick();
  const c = client({...stores,send:offline});
  await c.boot({afterLogin:true});
  assert.match(c.main.innerHTML, /Try again/);
  assert.ok(!c.calls.includes('/settings'));
});
