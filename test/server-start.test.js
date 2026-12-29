import '../public/offline-edits.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Run the actual client against disposable network, DOM and IndexedDB stand-ins.
// Recreating a client keeps the persistent stores and discards page state.
const src = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
// boot normally imports these from household.js. Exercise the actual link and status
// handling with the same isolated history, location and fetch as the rest of boot.
const household = readFileSync(new URL('../public/household.js', import.meta.url), 'utf8');
const linkSource = [
  household.match(/export function takeHouseholdLink\(\) \{[\s\S]*?\n\}/)[0],
  household.match(/export const gatewayLink=[\s\S]*?export function householdStatus\(\) \{[\s\S]*?\n\}/)[0],
].join('\n').replaceAll('export ', '');
function client({ send, db = new Map(), storage = new Map(), mode = 'server', stall, history, location = {pathname:'/'} }) {
  const chunk = (a, b) => src.slice(src.indexOf(a), src.indexOf(b, src.indexOf(a)));
  const apiSource = chunk('const saving = new Map();', '/** A tap the iPhone app').replace('export ', '');
  const bootSource = chunk('let themeWatch = false;', '// offline support needs');
  const main = { innerHTML: '' }, calls = [];
  const fetch = async (url, opts) => {
    const path = url.replace('/api/v1', '');
    calls.push(path);
    const reply = await send(path, opts);
    // the server's own answers are JSON; `text` stands for a page that something else sent
    const type = reply.text === undefined ? 'application/json' : 'text/html';
    return new Response(reply.text ?? JSON.stringify(reply.body ?? {}), { status: reply.status || 200, headers: { 'Content-Type': type, ...reply.headers } });
  };
  const store = {
    getItem: k => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, String(v)), removeItem: k => storage.delete(k),
  };
  const request = value => {
    const r = { result: value };
    queueMicrotask(() => r.onsuccess?.());
    return r;
  };
  const answers = { getAllKeys: () => request([...db.keys()]), delete: k => db.delete(k), get: k => stall === 'read' ? {} : request(db.get(k)), put: (v,k) => db.set(k,v), clear: () => db.clear() };
  const slowly = value => { const r = { result: value }; setTimeout(() => r.onsuccess?.(), 3000); return r; };
  const indexedDB = { open: () => stall === 'open' ? {} : (stall === 'slow' ? slowly : request)({ transaction: () => {
    const tx = { objectStore: () => answers };
    setImmediate(() => tx.oncomplete?.());
    return tx;
  } }) };
  const body = [
    // Include the same live-status guard for both browser and phone storage.
    household.match(/const liveOnly=[\s\S]*?export async function discardSoloCache\(\) \{[\s\S]*?\n\}/)[0].replaceAll('export ', ''),
    "const fail = e => {throw e;}, state = {}, $ = () => main, render = () => { main.innerHTML = 'login'; };",
    "const setOffline = t => { state.offline = t; }, setTitle = () => {}, applyTheme = () => {}, matchMedia = () => ({addEventListener() {}});",
    'const history = window.history || {state: null}, puts = [], scrollBack = (y, list) => puts.push([y, list]), keepPlace = () => {};',
    "const sessionStorage = localStorage, location = window.location, current = () => location.pathname, route = () => { main.innerHTML = 'library'; };",
    'const tapWaits = () => () => {};',
    'const watchSync = () => {}, refreshYear = () => {}, refreshTimer = () => {}, paintTimer = () => {}, refreshDupeBadge = () => {};',
    'const document = {documentElement:{classList:{toggle() {}}}};',
    linkSource, apiSource, bootSource, 'return {api, boot, state, puts};',
  ].join('\n');
  const run = new Function('window','fetch','indexedDB','localStorage','main',body);
  return { ...run({vestigoApp:{mode}, history, location},fetch,indexedDB,store,main), main, calls };
}
const allowed = { body: { auth_enabled:true, authenticated:true } };
const offline = () => { throw new Error('offline'); };
const ok = path => path === '/auth/status' ? allowed : {body:{ok:true}};
const tick = () => new Promise(resolve => setImmediate(resolve));

test('invitation and address links clear the fragment before checking the server, even on retry', async () => {
  for (const [kind, heading] of [['join', 'Invitation unavailable'], ['check-household', 'Check the address']]) {
    const location = new URL('https://example.test/#' + kind + '=' + 'a'.repeat(24));
    const replacements = [], requests = [];
    const history = { replaceState(_state, _title, path) {
      replacements.push(path);
      location.href = new URL(path, location).href;
    } };
    const c = client({ location, history, send(path, options) {
      requests.push([path, location.hash, options.cache, options.redirect]);
      return requests.length === 1 ? offline() : allowed;
    } });
    await c.boot();
    assert.match(c.main.innerHTML, /Try again/);
    c.main.onclick();
    await tick();
    assert.ok(c.main.innerHTML.includes(heading), c.main.innerHTML);
    assert.deepEqual(replacements, ['/']);
    assert.deepEqual(requests, Array(2).fill(['/auth/status', '', 'no-store', 'manual']));
    assert.deepEqual(c.calls, ['/auth/status', '/auth/status']);
  }
});

test('an offline status cannot stand in for a fresh household link check', async () => {
  const location = new URL('https://example.test/#join=' + 'b'.repeat(24));
  const c = client({ location, history: { replaceState() { location.hash = ''; } },
    send: () => ({ ...allowed, headers: { 'X-Vestigo-Offline': '1' } }) });
  await c.boot();
  assert.match(c.main.innerHTML, /Try again/);
  assert.deepEqual(c.calls, ['/auth/status']);
});

test('startup without an auth answer does not assume sign-in or start library requests', async () => {
  for (const send of [offline, () => ({ status:503 }), () => ({ body:{} })]) {
    const c = client({send});
    await c.boot();
    assert.ok(c.calls.every(p => p === '/auth/status'));
    assert.match(c.main.innerHTML, /Try again/);
  }
});

test('a proxy answering for a stopped server counts as a lost connection, and the server\'s own errors do not', async () => {
  let reply = ok;
  const c = client({ send: path => reply(path) });
  await c.boot();
  await c.api('/games/1');
  await tick();
  reply = () => ({ status: 502, text: '<h1>502 Bad Gateway</h1>' });
  assert.deepEqual(await c.api('/games/1'), { ok: true }, 'the saved copy');
  await assert.rejects(c.api('/games/2'), e => e.offline === true && !/HTTP|502/.test(e.message));
  await assert.rejects(c.api('/games/1', { method: 'PATCH', body: { rating: 5 } }), e => e.offline === true && /reach your server/.test(e.message));
  reply = () => ({ status: 504, text: '<h1>504 Gateway Time-out</h1>' });
  await assert.rejects(c.api('/sync', { method: 'POST' }), /took too long to answer. The change may still go through/);
  reply = () => ({ status: 502, body: { error: 'IGDB is unavailable' } });
  await assert.rejects(c.api('/games/1'), e => !e.offline && e.status === 502 && e.message === 'IGDB is unavailable');
});

test('a sign-in page in front of the server that ran out never brings up the server\'s own password form', async () => {
  let reply = ok;
  const c = client({ send: path => reply(path) });
  await c.boot();
  reply = () => ({ status: 401, text: '<a href="https://sign-in.example/">401 Unauthorized</a>' });
  await assert.rejects(c.api('/games/1'), e => e.proxySignIn === true && /Reload this page to sign in again/.test(e.message));
  assert.equal(c.main.innerHTML, 'library', 'the page stays');
  reply = () => ({ status: 401, body: { error: 'Unauthorized' } });
  await assert.rejects(c.api('/games/1'), e => e.status === 401 && !e.proxySignIn);
  assert.equal(c.main.innerHTML, 'login', 'the server\'s own sign-in still asks');
});

test('a page loaded again is put back where it was once it is drawn, and never behind a sign-in form', async () => {
  const list = { from: 480 };
  const left = () => ({ state: { y: 900, list }, replaceState() {} });
  const c = client({ send: ok, history: left() });
  await c.boot();
  assert.deepEqual(c.puts, [[900, list]]);
  const top = client({ send: ok });
  await top.boot();
  assert.deepEqual(top.puts, [], 'a first visit starts at the top');
  const out = client({ send: p => p === '/auth/status' ? { body: { auth_enabled: true, authenticated: false } } : { status: 401 }, history: left() });
  await out.boot();
  assert.equal(out.main.innerHTML, 'login');
  assert.deepEqual(out.puts, []);
});

test('a saved library still opens when the phone takes three seconds to open its store', async () => {
  const stores = {db:new Map(), storage:new Map()};
  const c = client({...stores, send:ok});
  await c.boot();
  await tick();
  const cold = client({...stores, stall:'slow', send:offline});
  await cold.boot();
  assert.equal(cold.main.innerHTML, 'library');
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

test('a session that expires while loading settings stops the remaining startup requests', async () => {
  const c = client({send:p => p === '/settings' ? {status:401} : ok(p)});
  await c.boot();
  assert.equal(c.main.innerHTML, 'login');
  assert.deepEqual(c.calls, ['/auth/status','/settings']);
});

test('only a returning session gets an explanation on the password form', async () => {
  const first = () => ({body:{auth_enabled:true, authenticated:false}});
  const newVisit = client({send:first});
  await newVisit.boot();
  assert.equal(newVisit.state.sessionEnded, false);
  const denied = client({send:() => ({body:{...first().body, session_ended:true}})});
  await denied.boot();
  assert.equal(denied.state.sessionEnded, true);
  assert.equal(denied.main.innerHTML, 'login');
  const stores = {db:new Map(), storage:new Map()};
  const signedIn = client({...stores,send:ok});
  await signedIn.boot();
  await signedIn.api('/auth/logout', {method:'POST'});
  assert.equal(signedIn.state.sessionEnded, false);
  const signedOut = client({...stores,send:first});
  await signedOut.boot();
  assert.equal(signedOut.state.sessionEnded, false);
});

test('a rejected status revokes the old offline launch before retry', async () => {
  const stores = {db:new Map(), storage:new Map()};
  await client({...stores,send:ok}).boot();
  await tick();
  const rejected = client({...stores,send:()=>({status:401})});
  await rejected.boot();
  assert.equal(rejected.main.innerHTML, 'login');
  assert.equal(rejected.state.sessionEnded, true);
  const again = client({...stores,send:offline});
  await again.boot();
  assert.notEqual(again.main.innerHTML, 'library');
});

test('login, logout and opening settings have bounded waits and never retry a POST', async () => {
  const paths = [];
  const c = client({send:(p,opts) => {
    if (['/auth/login','/auth/logout','/settings'].includes(p)) paths.push([p,Boolean(opts.signal)]);
    return ok(p);
  }});
  await c.api('/auth/login', {method:'POST',body:{}});
  await c.boot({afterLogin:true});
  await c.api('/auth/logout', {method:'POST'});
  assert.deepEqual(paths, [['/auth/login',true],['/settings',true],['/auth/logout',true]]);
});

test('a sign-in response without a usable session explains why the form came back', async () => {
  const c = client({send:()=>({body:{authenticated:false,auth_enabled:true}})});
  await c.boot({afterLogin:true});
  assert.equal(c.main.innerHTML, 'login');
  assert.match(c.main.textContent, /session/i);
  assert.deepEqual(c.calls, ['/auth/status']);
});

test('a denial in the Settings status check returns to sign-in even when it arrives before other requests', async () => {
  for (const loss of [{status:401}, {body:{authenticated:false,auth_enabled:true}}]) {
    let denied = false, finish;
    const c = client({send:p => !denied ? ok(p) : p === '/auth/status' ? loss : new Promise(resolve => { finish = resolve; })});
    await c.boot();
    denied = true;
    const pending = c.api('/settings');
    await c.api('/auth/status').catch(() => {});
    finish({body:{stale:true}});
    await assert.rejects(pending);
    assert.equal(c.main.innerHTML, 'login');
    assert.equal(c.state.needLogin, true);
  }
});

test('offline startup offers a working retry if opening or reading the saved library hangs', { timeout: 20000 }, async () => {
  const stores = {db:new Map(), storage:new Map()};
  await client({...stores,send:ok}).boot();
  await tick();
  for (const stall of ['open', 'read']) {
    let down = true;
    const c = client({...stores,stall,send:p => down ? offline() : ok(p)});
    await c.boot();
    assert.match(c.main.innerHTML, /Try again/);
    assert.deepEqual(c.calls, ['/auth/status']);
    down = false;
    c.main.onclick();
    await tick();
    assert.equal(c.main.innerHTML, 'library');
    assert.equal(c.calls.filter(p => p === '/auth/status').length, 2);
    assert.ok(!c.calls.includes('/auth/login'));
  }
});

test('a malformed status never opens the library or erases the last valid offline answer', async () => {
  const stores = {db:new Map(), storage:new Map()};
  await client({...stores,send:ok}).boot();
  await tick();
  for (const body of [{}, {authenticated:'yes'}]) {
    const malformed = client({...stores,send:()=>({body})});
    await malformed.boot();
    await tick();
    assert.match(malformed.main.innerHTML, /Try again/);
    assert.deepEqual(malformed.calls, ['/auth/status']);
  }
  const again = client({...stores,send:offline});
  await again.boot();
  assert.equal(again.main.innerHTML, 'library');
});

test('a malformed library response cannot overwrite the last readable iPhone copy', async () => {
  const stores = {db:new Map(), storage:new Map()};
  const saved = { items: [{ title: 'Lantern Lake' }] };
  let reply = {body:saved};
  const c = client({...stores, send:path => path === '/games' ? reply : ok(path)});
  await c.boot();
  await c.api('/games');
  await tick();
  reply = {text:'<html>Maintenance</html>'};
  await c.api('/games').catch(() => {});
  await tick();
  const next = client({...stores, send:offline});
  await next.boot();
  assert.deepEqual(await next.api('/games'), saved);
});

test('a cached status cannot confirm a new login even if the worker supplies it', async () => {
  const c = client({send:() => ({ ...allowed, headers:{ 'X-Vestigo-Offline':'1234' } })});
  await c.boot({afterLogin:true});
  assert.match(c.main.innerHTML, /Try again/);
  assert.deepEqual(c.calls, ['/auth/status']);
});

test('a background badge cannot hide an offline library that is still on screen', async () => {
  const stores = {db:new Map(), storage:new Map()};
  const live = client({...stores,send:ok});
  await live.boot();
  await live.api('/games');
  await tick();
  const next = client({...stores,send:path => path === '/stats/years' ? ok(path) : offline()});
  await next.boot();
  await next.api('/games');
  const t = next.state.offline;
  assert.ok(t);
  await next.api('/stats/years');
  assert.equal(next.state.offline, t);
});

const restorePath = '/backups/vestigo-before-import-2026-12-10-120000.db/restore';

test('phone restore retires the previous library and pending reads across restart', async () => {
  const stores = {db:new Map(), storage:new Map()};
  let release, title = 'Lantern Lake';
  const c = client({...stores, send:path => {
    if (path === restorePath) return {body:{ok:true,safety:'saved.db',after:{games:1}}};
    if (path === '/games/2' && title === 'Lantern Lake') return new Promise(resolve => { release = resolve; });
    if (path.startsWith('/games/')) return {body:{title}};
    return ok(path);
  }});
  await c.boot();
  await c.api('/games/1');
  await c.api('/games');
  const old = c.api('/games/2').catch(() => null);
  await c.api(restorePath,{method:'POST',body:{token:'preview'}});
  title = 'Morning Tide';
  await c.api('/games/2');
  release({body:{title:'Lantern Lake'}});
  await old;
  await tick();
  const next = client({...stores,send:offline});
  await next.boot();
  assert.equal(next.main.innerHTML, 'library');
  await assert.rejects(next.api('/games/1'), e => e.offline);
  await assert.rejects(next.api('/games'), e => e.offline);
  assert.equal((await next.api('/games/2')).title, 'Morning Tide');
});

test('phone keeps saved games after a restore preview or refusal', async () => {
  const stores = {db:new Map(), storage:new Map()};
  const c = client({...stores,send:path => path === restorePath ? {status:409} :
    path.startsWith(restorePath) ? {body:{token:'preview'}} : ok(path)});
  await c.boot();
  await c.api('/games/1');
  await c.api(restorePath + '?dry_run=true',{method:'POST'});
  await assert.rejects(c.api(restorePath,{method:'POST'}), e => e.status === 409);
  await tick();
  assert.equal((await client({...stores,send:offline}).api('/games/1')).ok,true);
});

test('a proxy page or incomplete reply cannot confirm a library restore', async () => {
  for (const reply of [{text:'<html>Maintenance</html>'},{body:{}},{body:{ok:true}}]) {
    const c = client({send:() => reply});
    await assert.rejects(c.api(restorePath,{method:'POST',body:{token:'preview'}}), /confirm.*restor/i);
  }
});

test('phone restart after restore dispatch cannot reopen old IDs before the receipt arrives', async () => {
  const stores = {db:new Map(), storage:new Map()};
  let release, started;
  const sent = new Promise(resolve => { started = resolve; });
  const c = client({...stores,send:path => path === restorePath ?
    new Promise(resolve => { release = resolve; started(); }) : ok(path)});
  await c.boot();
  await c.api('/games/1');
  await tick();
  const write = c.api(restorePath,{method:'POST',body:{token:'preview'}});
  await sent;
  try {
    const next = client({...stores,send:offline});
    await next.boot();
    assert.equal(next.main.innerHTML,'library');
    await assert.rejects(next.api('/games/1'), e => e.offline);
  } finally { release({body:{ok:true,safety:'saved.db'}}); await write; }
});

test('a dropped restore receipt cannot let an earlier read repopulate phone storage', async () => {
  const stores = {db:new Map(), storage:new Map()};
  let release;
  const c = client({...stores,send:path => {
    if (path === restorePath) return offline();
    if (path === '/games/1') return new Promise(resolve => { release = resolve; });
    return ok(path);
  }});
  await c.boot();
  const pending = c.api('/games/1').catch(() => null);
  await assert.rejects(c.api(restorePath,{method:'POST'}), /confirm the restore/);
  release({body:{title:'Lantern Lake'}});
  await pending;
  await tick();
  const next = client({...stores,send:offline});
  assert.equal((await next.api('/auth/status')).authenticated, true);
  await assert.rejects(next.api('/games/1'), e => e.offline);
});

for (const operation of ['rename','delete','missing','preview','refused']) {
  test('phone offline game after ' + operation + ' and delayed earlier replies', async () => {
    const id = '/games/1', old = {id:1,title:'Night Sky',notes:'old',minutes:17}, other = {id:2,title:'Pines',minutes:30};
    const detail = {...old, sessions:[{minutes:17}]};
    const page = {items:[old,other],total:2};
    const releases = [];
    const stores = {db:new Map(), storage:new Map()};
    let send = ok;
    const c = client({...stores,send:path => send(path)});
    await c.api('/auth/status');
    const read = (path,data,wait) => {
      send = () => wait ? new Promise(resolve => releases.push(() => resolve({body:data}))) : {body:data};
      return c.api(path);
    };
    await read('/games', page);
    await read(id, detail);
    await read('/games/2', other);
    const pending = [read('/games', page, true),read(id,detail,true)];
    const gone = operation === 'delete' || operation === 'missing';
    const name = operation === 'rename' ? 'Clear Sky' : old.title;
    const method = operation === 'rename' ? 'PATCH' : operation === 'missing' ? 'GET' : 'DELETE';
    const path = operation === 'preview' ? id + '?force=true&dry_run=true' : id;
    const status = operation === 'refused' ? 409 : operation === 'missing' ? 404 : 200;
    const reply = operation === 'rename' ? {...old,title:name,notes:'edited',change:{id:42}} :
      status === 404 ? {error:'Game not found'} : status === 409 ? {error:'Conflict'} : {ok:true};
    send = () => ({status,body:reply});
    if (status === 200) await c.api(path,{method});
    else await assert.rejects(c.api(path,{method}),e => e.status === status);
    assert.equal(releases.length,2);
    for (const release of releases) release();
    await Promise.allSettled(pending);
    await tick();
    const next = client({...stores,send:offline});
    const saved = path => next.api(path).catch(e => { assert.ok(e.offline); return null; });
    const game = await saved(id);
    const list = await saved('/games');
    if (gone) assert.equal(game,null);
    else {
      assert.equal(game.title,name);
      assert.equal(game.notes,operation==='rename' ? 'edited' : 'old');
      assert.deepEqual(game.sessions,detail.sessions);
    }
    assert.deepEqual(list.items.map(g => g.title),gone ? ['Pines'] : [name,'Pines']);
    assert.equal(list.total,gone ? 1 : 2);
    assert.equal((await saved('/games/2')).title,'Pines');
  });
}

for (const order of ['separate games', 'same game', 'reversed']) {
  test('phone overlapping edits of ' + order, async () => {
    const a = {id:1, title:'Lake'}, b = {id:2,title:'Mountain'};
    const id = order === 'separate games' ? 2 : 1;
    const stops = [];
    const stores = {db:new Map(), storage:new Map()};
    const c = client({...stores,send:(path,opts) => {
      if (opts.method === 'PATCH') return new Promise(resolve => stops.push(() => resolve({body:JSON.parse(opts.body)})));
      if (path === '/auth/status') return allowed;
      return {body:path === '/games' ? {items:[a,b],total:2} : path === '/games/1' ? a : b};
    }});
    for (const path of ['/auth/status','/games','/games/1','/games/2']) await c.api(path);
    await tick();
    const save = (id,title) => c.api('/games/'+id,{method:'PATCH',body:{id,title}});
    const first = save(1,'Day');
    const second = save(id,'Night');
    const reverse = order === 'reversed';
    stops[reverse ? 1 : 0]();
    await (reverse ? second : first);
    stops[reverse ? 0 : 1]();
    await (reverse ? first : second);
    const next = client({...stores,send:offline});
    const saved = path => next.api(path);
    assert.equal((await saved('/games/1')).title, id === 2 ? 'Day' : 'Night');
    assert.equal((await saved('/games/2')).title, id === 2 ? 'Night' : 'Mountain');
    assert.deepEqual((await saved('/games')).items.map(g => g.title),id === 2 ? ['Day','Night'] : ['Night','Mountain']);
  });
}

test('the phone page uses saved detail to adjust totals for an off-page deletion only once', async () => {
  const stores = {db:new Map(), storage:new Map()};
  const first = {id:1,title:'Highland',minutes:85};
  const other = {id:2,title:'Meadow',minutes:30,hidden:false,entry_count:1,platforms:['manual']};
  const initial = {total:3,limit:1,items:[first],total_minutes:135,max_minutes:85};
  const all = '/games?limit=1&hidden=all&sort=playtime';
  const c = client({...stores,send:(p,opt) => p === '/auth/status' ? allowed : opt.method === 'DELETE' ?
    {body:{ok:true}} : {body:p === all ? initial : other}});
  await c.api('/auth/status');
  await c.api(all);
  await c.api('/games/2');
  await c.api('/games/2',{method:'DELETE'});
  await c.api('/games/2',{method:'DELETE'});
  const cold = client({...stores,send:offline});
  assert.deepEqual(await cold.api(all),{...initial,total:2,total_minutes:105});
});

test('the iPhone drops saved tab trails across sign-out and library restore, preserving them on refusal', async () => {
  for (const op of ['logout','denied','restore','refused']) {
    const stores = {db:new Map(),storage:new Map([['vestigo-tabs','{"/library":[{"p":"/game/8"}]}']])};
    const c = client({...stores,send:p => p === '/auth/status' ? allowed : op === 'denied'
      ? {status:401} : op === 'refused' ? {status:409} : {body:{ok:true,safety:'old.db'}}});
    await c.api('/auth/status');
    c.state.memoryDraft = { picks: new Map([['private', 1]]) };
    const path = op === 'logout' ? '/auth/logout' : op === 'denied' ? '/games' : '/backups/old.db/restore';
    await c.api(path,{method:op === 'denied' ? 'GET' : 'POST'}).catch(()=>{});
    assert.equal(stores.storage.has('vestigo-tabs'),op === 'refused',op);
    assert.equal(!!c.state.memoryDraft,op === 'refused',op);
  }
});

test('reauthentication returns to the clean import section without reusing a private route or draft', async () => {
  for (const [path, action, expected] of [
    ['/settings#import','denied','/settings#import'], ['/settings#import','logout','/'],
    ['/settings#import','restore','/'], ['/game/52','denied','/'], ['/library?q=private','denied','/'],
  ]) {
    let next;
    const history = {state:{tab:'/more',n:3,y:900},replaceState:(state,_,url)=>{ next = [state,url]; }};
    const c = client({history,location:new URL(path,'https://example.test'),send:p => p === '/auth/status' ? allowed
      : action === 'denied' ? {status:401} : {body:{ok:true,safety:'old.db'}}});
    await c.api('/auth/status');
    const write = action === 'denied' ? '/import' : action === 'restore' ? '/backups/old.db/restore' : '/auth/logout';
    await c.api(write,{method:'POST'}).catch(e => { if (action !== 'denied') throw e; });
    assert.deepEqual(next,[{n:0},expected]);
  }
});

// A connection can return an HTML portal or half of a JSON reply with HTTP 200.
// One tap must never yield a success message or an automatic second submission.
for (const [path,method,body,valid] of [
  ['/auth/login','POST',{}, {ok:true}],
  ['/auth/logout','POST',{}, {ok:true}],
  ['/auth/password','PUT',{password:'example'}, {ok:true,auth_enabled:true}],
  ['/auth/password','PUT',{password:''}, {ok:true,auth_enabled:false}],
]) {
  test('confirm '+path+' '+String(valid.auth_enabled ?? '')+' from a complete reply, once',async()=>{
    const invalid = [{text:'<html>Offline</html>'},{text:'{'},{text:'null'},{body:{}},{body:{ok:false}},{body:{ok:1}},
      {body:valid, headers:{'X-Vestigo-Offline':'1'}}];
    if(path==='/auth/password') invalid.push({body:{ok:true}},{body:{ok:true,auth_enabled:!valid.auth_enabled}});
    for(const answer of invalid){
      const c=client({send:()=>answer});
      await assert.rejects(c.api(path,{method,body}),/confirm/i,JSON.stringify(answer));
      assert.deepEqual(c.calls,[path]);
    }
    const c=client({send:(_p,opts)=>{assert.ok(opts.signal); return {body:valid};}});
    assert.deepEqual(await c.api(path,{method,body}),valid);
    assert.deepEqual(c.calls,[path]);
  });
}

test('a truncated reply cannot confirm a write or hide an ordinary rejection',async()=>{
  for(const method of ['POST','PATCH','PUT','DELETE']){
    for(const text of ['{','<html>Unavailable</html>','','null','false','"ok"']){
      const c=client({send:()=>({text})});
      await assert.rejects(c.api('/sessions',{method}),/confirm/i);
      assert.deepEqual(c.calls,['/sessions']);
    }
    const refused=client({send:()=>({status:409,body:{error:'Library changed'}})});
    await assert.rejects(refused.api('/sessions',{method}),e=>e.status===409&&e.message==='Library changed');
  }
});

test('a cancelled household badge read or ended grant cannot start another personal request', async () => {
  const fn = src.match(/async function refreshDupeBadge\(\) \{[\s\S]*?\n\}/)[0];
  const refresh = new Function('state', 'api', 'applyBadges', fn + '\nreturn refreshDupeBadge();');
  const c = client({send:offline});
  c.state.household = {device:'tablet'};
  await refresh(c.state, c.api, () => {});
  assert.deepEqual(c.calls, ['/logs?level=error&limit=1']);
  // A restricted logs endpoint alone need not prevent a valid library badge.
  for (const status of [401, 403]) {
    const calls = [];
    await refresh({household:{device:'tablet'}}, async path => {
      calls.push(path);
      if (calls.length === 1) throw Object.assign(new Error('Unavailable'), {status});
      return {counts:{suggestions:1,double_counted:0,different_games:0}};
    }, () => {});
    assert.equal(calls.length, status === 401 ? 1 : 2);
  }
});

test('a live Household status retires solo phone answers even before a new page opens', async () => {
  const stores = {db:new Map(), storage:new Map()};
  const game = {items:[{title:'Lantern Lake'}]};
  let send = path => path === '/games' ? {body:game} : ok(path);
  const phone = client({...stores, send:path => send(path)});
  await phone.boot();
  await phone.api('/games');
  await tick();
  send = offline;
  assert.deepEqual(await phone.api('/games'), game);

  // The server was converted from another device. The status request finishes
  // before navigation, and then this phone loses its connection.
  send = () => ({headers:{'X-Vestigo-Household':'1'},
    body:{runtime:'server', auth_enabled:true, authenticated:false, household:{}}});
  await phone.api('/auth/status');
  send = offline;
  await assert.rejects(phone.api('/games'), e => e.offline === true);
  const cold = client({...stores, send:offline});
  await cold.boot();
  assert.match(cold.main.innerHTML, /Try again/);
  assert.deepEqual(cold.calls, ['/auth/status']);
});

for (const html of [false, true]) {
  test(`a marked ${html ? 'plain text' : 'JSON'} game error retires solo phone access before a status check`, async () => {
    const stores = { db: new Map(), storage: new Map() };
    const game = { items: [{ title: 'Saved game' }] };
    let send = path => path === '/games' ? { body: game } : ok(path);
    const phone = client({ ...stores, send: path => send(path) });
    await phone.boot();
    await phone.api('/games');
    await tick();
    send = offline;
    assert.deepEqual(await phone.api('/games'), game);
    send = () => ({ headers: { 'X-Vestigo-Household': '1' }, status: 503,
      ...(html ? { text: 'Server unavailable' } : { body: { error: 'Try again' } }) });
    await assert.rejects(phone.api('/games'));
    send = offline;
    await assert.rejects(phone.api('/games'), e => e.offline === true);
    const cold = client({ ...stores, send: offline });
    await cold.boot();
    assert.match(cold.main.innerHTML, /Try again/);
    assert.deepEqual(cold.calls, ['/auth/status']);
  });
}

test('an older solo status arriving after the first Household game response cannot reopen phone storage', async () => {
  const stores = { db: new Map(), storage: new Map() };
  let send = ok;
  const phone = client({ ...stores, send: path => send(path) });
  await phone.boot();
  const reply = Promise.withResolvers();
  send = path => path === '/auth/status' ? reply.promise
    : { headers: { 'X-Vestigo-Household': '1' }, status: 503, body: { error: 'Try again' } };
  const pending = phone.api('/auth/status');
  await assert.rejects(phone.api('/games'));
  reply.resolve({ body: { ...allowed.body, runtime: 'server' } });
  await assert.rejects(pending, /Session changed/);
  assert.equal(stores.storage.has('vestigo-offline-library'), false);
  assert.equal(stores.storage.get('vestigo-household-live'), '1');
});
