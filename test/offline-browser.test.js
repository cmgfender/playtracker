import '../public/offline-edits.js';
// Exercise the actual service worker with a disposable, persistent CacheStorage.
// Each worker() invocation loses all memory as it would after a browser restart.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const source = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
const origin = 'https://library.test';
const pathOf = key => {
  const url = new URL(key.url ?? key, origin);
  return url.pathname + url.search;
};
const ok = () => Response.json({ authenticated: true, auth_enabled: true, private_field: 'omit' });
const game = () => Response.json({ title: 'Lantern Lake' });
const disconnected = () => { throw new TypeError('Disconnected'); };

function worker(entries = new Map(), waitForLifetime = true) {
  const cache = {
    async keys() { return [...entries.keys()].map(key => new Request(new URL(key, origin))); },
    async put(key, value) { entries.set(pathOf(key), value.clone()); },
    async match(key) { return entries.get(pathOf(key))?.clone(); },
    async delete(key) { return entries.delete(pathOf(key)); },
  };
  const caches = { open: async () => cache, match: cache.match };
  const listeners = {};
  let network = () => {};
  const self = { importScripts(file) { assert.equal(file, '/offline-edits.js'); }, addEventListener(type, handler) { listeners[type] = handler; } };
  const run = new Function('self', 'location', 'caches', 'fetch', source);
  run(self, new URL(origin), caches, async req => network(req));
  return async (path, send, method = 'GET') => {
    network = send;
    const request = new Request(origin + '/api/v1' + path, { method });
    const tasks = [];
    let response;
    listeners.fetch({ request, respondWith(promise) { response = promise; }, waitUntil(promise) { tasks.push(promise); } });
    const reply = await (response || send(request));
    if (waitForLifetime) await Promise.all(tasks);
    return reply;
  };
}

test('Household migration never replays the solo library, even when browser cleanup fails', async () => {
  const cache = new Map(), run = worker(cache);
  await run('/auth/status', ok);
  await run('/games/1', game);
  assert.equal((await run('/games/1', disconnected)).status, 200);
  const marked = body => Response.json(body, { headers: { 'X-Vestigo-Household':'1' } });
  cache.delete = () => { throw new Error('Storage unavailable'); };
  const setup = await run('/household/setup', () => marked({ device:'new-device' }), 'POST');
  assert.deepEqual(await setup.json(), { device:'new-device' });
  for (const path of ['/games/1','/auth/status']) {
    assert.equal((await run(path, disconnected)).status, 503);
  }
  delete cache.delete;
  await run('/auth/status', () => marked({ authenticated:true, household:{} }));
  assert.equal(cache.size, 0);
  const restarted = worker(cache);
  assert.equal((await restarted('/auth/status', disconnected)).status, 503);
  await restarted('/auth/status', ok);
  await restarted('/games/1', game);
  assert.equal((await restarted('/games/1', disconnected)).status, 200);
});

const householdReply = (status = 200) => Response.json(status === 200 ? { ok:true } : { error:'Unlock your library.' },
  { status, headers:{ 'X-Vestigo-Household':'1' } });

for (const [path, method, status] of [
  ['/games/1', 'GET', 401], ['/summary', 'GET', 200], ['/auth/logout', 'POST', 200], ['/games/1', 'GET', 503],
]) {
  test(`a first household reply on ${method} ${path} (${status}) retires the old solo library before restart`, async () => {
    const cache = new Map(), run = worker(cache);
    await run('/auth/status', ok);
    await run('/games/1', game);
    assert.equal((await run('/games/1', disconnected)).status, 200);
    const live = await run(path, () => householdReply(status), method);
    assert.equal(live.status, status);
    const restart = worker(cache);
    const [access, detail] = await Promise.all([restart('/auth/status', disconnected), restart('/games/1', disconnected)]);
    assert.deepEqual([access.status, detail.status], [503, 503]);
  });
}

test('a marked non-JSON error never falls back to the solo player’s saved game', async () => {
  const cache = new Map(), run = worker(cache);
  await run('/auth/status', ok);
  await run('/games/1', game);
  const response = await run('/games/1', () => new Response('Try later', {
    status: 503, headers: { 'X-Vestigo-Household':'1' },
  }));
  assert.equal(response.status, 503);
  assert.equal(await response.text(), 'Try later');
  assert.equal((await worker(cache)('/games/1', disconnected)).status, 503);
});

test('late solo replies cannot bring back an offline copy after a household response', async () => {
  const cache = new Map(), run = worker(cache);
  await run('/auth/status', ok);
  let finishStatus, finishGame;
  const status = run('/auth/status', () => new Promise(resolve => { finishStatus = resolve; }));
  const detail = run('/games/1', () => new Promise(resolve => { finishGame = resolve; }));
  await run('/summary', () => householdReply(401));
  finishStatus(ok());
  finishGame(game());
  await Promise.all([status, detail]);
  const next = worker(cache);
  assert.equal((await next('/auth/status', disconnected)).status, 503);
  assert.equal((await next('/games/1', disconnected)).status, 503);
  // A new solo sign-in on the same origin can start a separate offline session.
  await next('/auth/status', ok);
  assert.equal((await next('/games/1', disconnected)).status, 503);
  await next('/games/1', game);
  assert.equal((await next('/games/1', disconnected)).status, 200);
});

test('when storage cleanup fails, the first marked game response still blocks old copies', async () => {
  const cache = new Map(), run = worker(cache);
  await run('/auth/status', ok);
  await run('/games/1', game);
  cache.delete = () => { throw new Error('Storage unavailable'); };
  assert.equal((await run('/games/1', () => householdReply(401))).status, 401);
  assert.equal((await run('/games/1', disconnected)).status, 503);
  assert.equal((await worker(cache)('/games/1', disconnected)).status, 503, 'the saved session was retired across restart');
  delete cache.delete;
  await run('/auth/status', ok);
  assert.equal((await run('/games/1', disconnected)).status, 503);
});

test('returning browser reopens saved data after restart with just the offline status it needs', async () => {
  const cache = new Map(), first = worker(cache);
  await first('/auth/status', ok);
  await first('/games/1', game);
  const next = worker(cache);
  const status = await next('/auth/status', disconnected);
  assert.equal(status.status, 200);
  assert.ok(status.headers.has('X-Vestigo-Offline'));
  assert.deepEqual(await status.json(), { authenticated: true, auth_enabled: true });
  assert.deepEqual(await (await next('/games/1', disconnected)).json(), { title: 'Lantern Lake' });
});

for (const [reason, path, method, reply] of [
  ['logout', '/auth/logout', 'POST', () => Response.json({ ok: true })],
  ['signed-out status', '/auth/status', 'GET', () => Response.json({ authenticated: false })],
  ['expired session', '/settings', 'GET', () => new Response('', { status: 401 })],
]) {
  test('browser forgets saved games on ' + reason + ' including a pending reply', async () => {
    const cache = new Map(), first = worker(cache);
    await first('/auth/status', ok);
    await first('/games/1', game);
    let release;
    const pending = first('/games/2', () => new Promise(resolve => { release = resolve; }));
    await first(path, reply, method);
    release(game());
    await pending;
    const next = worker(cache);
    for (const item of ['/games/1', '/games/2', '/auth/status']) {
      assert.equal((await next(item, disconnected)).status, 503, item + ' after restart');
    }
    await next('/auth/status', ok);
    assert.equal((await next('/games/1', disconnected)).status, 503);
    assert.equal((await next('/games/2', disconnected)).status, 503);
  });
}

test('a failed logout and malformed status leave the previous saved library intact', async () => {
  const run = worker();
  await run('/auth/status', ok);
  await run('/games/1', game);
  await run('/auth/logout', () => Response.json({ ok: false }), 'POST');
  await run('/auth/status', () => new Response('<html>Proxy error</html>'));
  assert.equal((await run('/auth/status', disconnected)).status, 200);
  assert.equal((await run('/games/1', disconnected)).status, 200);
});

test('no session can be established from a page shell or a late status after logout', async () => {
  const run = worker();
  let release;
  const pending = run('/auth/status', () => new Promise(resolve => { release = resolve; }));
  await run('/auth/logout', () => Response.json({ ok: true }), 'POST');
  release(ok());
  await pending;
  await run('/games/1', game);
  assert.equal((await run('/auth/status', disconnected)).status, 503);
  assert.equal((await run('/games/1', disconnected)).status, 503);
});

test('maintenance HTML cannot replace an offline game', async () => {
  const run = worker();
  await run('/auth/status', ok);
  await run('/games/1', game);
  await run('/games/1', () => new Response('<html>Maintenance</html>'));
  const saved = await run('/games/1', disconnected);
  assert.equal(saved.status, 200);
  assert.equal((await saved.json()).title, 'Lantern Lake');
});

for (const [proxy, reply] of [
  ['nginx', () => new Response('<h1>502 Bad Gateway</h1>', { status: 502, headers: { 'Content-Type': 'text/html' } })],
  ['Traefik', () => new Response('404 page not found\n', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })],
  ['Cloudflare', () => new Response('<title>1033</title>', { status: 530, headers: { 'Content-Type': 'text/html; charset=UTF-8' } })],
]) {
  test(proxy + ' answering for a stopped server opens the saved library, as a lost connection does', async () => {
    const run = worker();
    await run('/auth/status', ok);
    await run('/games/1', game);
    assert.deepEqual(await (await run('/auth/status', reply)).json(), { authenticated: true, auth_enabled: true });
    const saved = await run('/games/1', reply);
    assert.equal(saved.status, 200);
    assert.ok(saved.headers.has('X-Vestigo-Offline'));
    assert.equal((await saved.json()).title, 'Lantern Lake');
    assert.deepEqual(await (await run('/games/2', reply)).json(), { error: 'offline' }, 'never saved');
    assert.equal((await run('/games/1', disconnected)).status, 200, 'the saved copy is still there');
  });
}

test('an error from the server itself is passed on, not hidden behind a saved copy', async () => {
  const run = worker();
  await run('/auth/status', ok);
  await run('/games/1', game);
  const own = await run('/games/1', () => Response.json({ error: 'IGDB is unavailable' }, { status: 502 }));
  assert.equal(own.status, 502);
  assert.deepEqual(await own.json(), { error: 'IGDB is unavailable' });
});

const restorePath = '/backups/vestigo-before-import-2026-12-10-120000.db/restore';
const restored = () => Response.json({ ok:true, safety:'saved.db', after:{games:1} });

test('browser restore retires the previous library and pending reads across restart', async () => {
  const cache = new Map(), run = worker(cache);
  await run('/auth/status', ok);
  await run('/games/1', game);
  await run('/games', () => Response.json({items:[{title:'Lantern Lake'}]}));
  let release;
  const old = run('/games/2', () => new Promise(resolve => { release = resolve; }));
  const result = await run(restorePath, restored, 'POST');
  assert.equal((await result.json()).safety, 'saved.db');
  await run('/games/2', () => Response.json({title:'Morning Tide'}));
  release(game());
  await old;
  const next = worker(cache);
  assert.equal((await next('/auth/status', disconnected)).status, 200);
  assert.equal((await next('/games/1', disconnected)).status, 503);
  assert.equal((await next('/games', disconnected)).status, 503);
  assert.equal((await (await next('/games/2', disconnected)).json()).title, 'Morning Tide');
});

test('browser keeps saved games after a restore preview or refusal', async () => {
  const cache = new Map(), run = worker(cache);
  await run('/auth/status', ok);
  await run('/games/1', game);
  await run(restorePath + '?dry_run=true', () => Response.json({token:'preview'}), 'POST');
  await run(restorePath, () => Response.json({error:'Preview again'}, {status:409}), 'POST');
  assert.equal((await worker(cache)('/games/1', disconnected)).status, 200);
});

test('browser restart after restore dispatch cannot reopen old IDs before the receipt arrives', async () => {
  const cache = new Map(), run = worker(cache);
  await run('/auth/status', ok);
  await run('/games/1', game);
  let release, started;
  const sent = new Promise(resolve => { started = resolve; });
  const write = run(restorePath, () => new Promise(resolve => { release = resolve; started(); }), 'POST');
  await sent;
  try {
    const next = worker(cache);
    assert.equal((await next('/auth/status', disconnected)).status, 200);
    assert.equal((await next('/games/1', disconnected)).status, 503);
  } finally { release(restored()); await write; }
});

for (const operation of ['rename','delete','missing','preview','refused']) {
  test('browser offline game after ' + operation + ' and delayed earlier replies', async () => {
    const id = '/games/1', old = {id:1,title:'Night Sky',notes:'old',minutes:17}, other = {id:2,title:'Pines',minutes:30};
    const detail = {...old, sessions:[{minutes:17}]};
    const page = {items:[old,other],total:2};
    const releases = [];
    const cache = new Map(), run = worker(cache);
    await run('/auth/status',ok);
    const read = (path,data,wait) => run(path, () => wait ?
      new Promise(resolve => releases.push(() => resolve(Response.json(data)))) : Response.json(data));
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
    assert.equal((await run(path,() => Response.json(reply,{status}),method)).status,status);
    assert.equal(releases.length,2);
    for (const release of releases) release();
    await Promise.allSettled(pending);
    const next = worker(cache);
    const saved = async path => {
      const response = await next(path,disconnected);
      if (!response.ok) { assert.equal(response.status,503); return null; }
      return response.json();
    };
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
  test('browser overlapping edits of ' + order, async () => {
    const a = {id:1, title:'Lake'}, b = {id:2,title:'Mountain'};
    const id = order === 'separate games' ? 2 : 1;
    const stops = [];
    const cache = new Map(), run = worker(cache);
    await run('/auth/status',ok);
    await run('/games',() => Response.json({items:[a,b],total:2}));
    for (const g of [a,b]) await run('/games/'+g.id,() => Response.json(g));
    const save = (id,title) => run('/games/'+id,() => new Promise(resolve =>
      stops.push(() => resolve(Response.json({id,title})))), 'PATCH');
    const first = save(1,'Day');
    const second = save(id,'Night');
    const reverse = order === 'reversed';
    stops[reverse ? 1 : 0]();
    await (reverse ? second : first);
    stops[reverse ? 0 : 1]();
    await (reverse ? first : second);
    const next = worker(cache);
    const saved = async path => (await next(path,disconnected)).json();
    assert.equal((await saved('/games/1')).title, id === 2 ? 'Day' : 'Night');
    assert.equal((await saved('/games/2')).title, id === 2 ? 'Night' : 'Mountain');
    assert.deepEqual((await saved('/games')).items.map(g => g.title),id === 2 ? ['Day','Night'] : ['Night','Mountain']);
  });
}

test('offline lists respect visibility, favorite and status after an edit', () => {
  const game = {id:7,title:'Evergreen',hidden:false,favorite:true,status:'playing'};
  const saved = {items:[game],total:1};
  const request = globalThis.vestigoGameRequests();
  const edit = request('/games/7').confirm('PATCH',200,{...game,hidden:true,favorite:false,status:'completed'});
  for (const path of ['/games','/games?hidden=all&favorite=true','/games?hidden=all&status=playing,paused']) {
    assert.deepEqual(edit.update(path,saved),{items:[],total:0},path);
  }
  const all = edit.update('/games?hidden=all',saved);
  assert.equal(all.items[0].hidden,true);
  assert.equal(all.items[0].favorite,false);
  assert.equal(all.items[0].status,'completed');
  const show = request('/games/7').confirm('PATCH',200,game);
  assert.deepEqual(show.update('/games?hidden=only',all),{items:[],total:0});
});

test('offline edits leave other game IDs and unrelated HTTP errors alone', () => {
  const request = globalThis.vestigoGameRequests();
  assert.equal(request('/games/7').confirm('GET',404,{error:'Page not found'}),null);
  const remove = request('/games/7?force=true').confirm('DELETE',200,{ok:true});
  assert.ok(remove.matches('/games/7?sessions=10'));
  assert.ok(remove.matches('/games/7/achievements'));
  assert.ok(!remove.matches('/games/70'));
  assert.ok(!remove.matches('/games/70/achievements'));
});

test('confirmed edits add eligible rows to saved collections, in order and without detail fields', () => {
  const request = globalThis.vestigoGameRequests();
  const game = {id:7,title:'Evergreen',hidden:false,favorite:true,status:'completed',minutes:61,
    platforms:['manual'],entry_count:1,manual_system:'PS2',last_played_at:123};
  const edit = request('/games/7').confirm('PATCH',200,{...game,change:{id:99},entries:[{meta:'private'}],stamped:true});
  const other = {...game,id:8,title:'Bay',minutes:40};
  const saved = {total:1,total_minutes:40,max_minutes:40,items:[other]};
  const path = '/games?favorite=true&status=playing,completed&sort=playtime';
  const expected = {total:2,total_minutes:101,max_minutes:61,items:[game,other]};
  const result = edit.update(path,saved);
  assert.deepEqual(result,expected);
  assert.deepEqual(edit.update(path,result),expected);
  assert.deepEqual(edit.update('/games?sort=title',saved).items,[other,game]);
  assert.deepEqual(edit.update(path,{...saved,limit:1}),{...expected,limit:1,items:[game]});
  for (const excluded of ['hidden=only','status=playing','platform=steam','q=other','offset=5','tag=genre:Shooter']) {
    assert.equal(edit.update('/games?'+excluded,saved),saved,excluded);
  }
  const partial = {...saved,total:400};
  assert.equal(edit.update(path,partial),partial);
});

test('removing the longest game fixes minutes and scale, retaining minutes from later pages', () => {
  const request = globalThis.vestigoGameRequests();
  const old = {id:7,title:'Evergreen',minutes:61,favorite:true};
  const other = {id:8,title:'Bay',minutes:40,favorite:true};
  const saved = {total:2,total_minutes:101,max_minutes:61,items:[old,other]};
  const path = '/games?sort=playtime&favorite=true';
  const edit = request('/games/7').confirm('PATCH',200,{...old,favorite:false});
  const remaining = {total:1,total_minutes:40,max_minutes:40,items:[other]};
  assert.deepEqual(edit.update(path,saved),remaining);
  const remove = request('/games/7').confirm('DELETE',200,{ok:true});
  assert.deepEqual(remove.update(path,{...saved,total:3,total_minutes:130}),{...remaining,total:2,total_minutes:69});
  const missing = request('/games/8').confirm('GET',404,{error:'Game not found'});
  assert.deepEqual(missing.update(path,remaining),{total:0,total_minutes:0,max_minutes:0,items:[]});
});

test('renaming a game keeps its session history with the current game title', () => {
  const old = {id:7,title:'Evergreen',sessions:[{game_id:7,title:'Evergreen',minutes:61,note:'Evergreen'}],
    entries:[{title:'Store name'}]};
  const edit = globalThis.vestigoGameRequests()('/games/7').confirm('PATCH',200,{id:7,title:'Summit'});
  assert.deepEqual(edit.update('/games/7?sessions=8',old),{...old,title:'Summit',sessions:[{...old.sessions[0],title:'Summit'}]});
  assert.equal(old.sessions[0].title,'Evergreen');
});

test('cached game detail corrects the totals for an edit outside the saved first page', async () => {
  const cache = new Map(), run = worker(cache);
  await run('/auth/status',ok);
  const first = {id:1,title:'Highland',minutes:85};
  const other = {id:2,title:'Meadow',minutes:30,hidden:false,entry_count:1,platforms:['manual']};
  const initial = {total:2,limit:1,items:[first],total_minutes:115,max_minutes:85};
  await run('/games',() => Response.json(initial));
  await run('/games/2',() => Response.json(other));
  const read = async () => (await worker(cache)('/games',disconnected)).json();
  await run('/games/2',() => Response.json({...other,hidden:true}),'PATCH');
  const single = {...initial,total:1,total_minutes:85};
  assert.deepEqual(await read(),single);
  await run('/games/2',() => Response.json(other),'PATCH');
  assert.deepEqual(await read(),initial);
  await run('/games/2',() => Response.json({ok:true}),'DELETE');
  assert.deepEqual(await read(),single);
  await run('/games/2',() => Response.json({error:'Game not found'},{status:404}));
  assert.deepEqual(await read(),single);
});


test('an immediate edit updates Favorites before the next offline launch', async () => {
  // The browser can consume respondWith while waitUntil still has work to do.
  const cache = new Map(), run = worker(cache, false);
  const favorites = '/games?favorite=true&sort=playtime';
  await run('/auth/status', ok);
  const empty = Response.json({items:[], total:0, total_minutes:0, max_minutes:0});
  const copy = empty.clone();
  empty.clone = () => ({
    async text() {
      await new Promise(resolve => setTimeout(resolve, 35));
      return copy.text();
    },
  });
  await run(favorites, () => empty);
  const saved = {id:1, title:'Evening Pond', platforms:['manual'], manual_system:'PS2',
    minutes:37, favorite:true, is_played:true, played:true, entry_count:1};
  await run('/games/1', () => Response.json(saved), 'PATCH');
  const next = worker(cache);
  const offline = await next(favorites, disconnected);
  assert.equal(offline.status, 200);
  const list = await offline.json();
  assert.deepEqual(list.items, [saved]);
  assert.equal(list.total_minutes, 37);
});

const firstPage = '/games?limit=120&offset=0&sort=recent';

test('closing the browser when the library opens keeps the first page for offline restart', async () => {
  const cache = new Map(), run = worker(cache, false);
  await run('/auth/status', ok);
  const list = { items: [{ id: 1, title: 'Lantern Lake' }], total: 1 };
  const live = Response.json(list);
  const copy = live.clone();
  live.clone = () => ({
    async text() {
      await new Promise(resolve => setImmediate(resolve));
      return copy.text();
    },
  });
  const response = await run(firstPage, () => live);
  // Restart with only the data committed when the page received its response.
  const reopened = worker(new Map(cache));
  assert.deepEqual(await response.json(), list);
  const saved = await reopened(firstPage, disconnected);
  assert.equal(saved.status, 200);
  assert.deepEqual(await saved.json(), list);
});

test('a stalled offline copy cannot hold the live library open indefinitely', {timeout:5000}, async () => {
  const run = worker(new Map(), false);
  await run('/auth/status', ok);
  const live = Response.json({items:[], total:0});
  let release;
  const blocked = new Promise(resolve => { release = resolve; });
  live.clone = () => ({ text: () => blocked });
  try {
    assert.equal(await run(firstPage, () => live), live);
  } finally {
    release('{"items":[],"total":0}');
  }
});

for (const method of ['PATCH', 'PUT']) {
  test('offline ownership and price follow the saved game after ' + method, async () => {
    const cache = new Map(), run = worker(cache);
    await run('/auth/status',ok);
    const old = {id:4,title:'Lantern Lake',have:'bought',have_via:null,paid:49,minutes:90,hidden:false,platforms:['manual'],entry_count:1};
    const detail = {...old,sessions:[{game_id:4,title:old.title,minutes:90}]};
    const change = {have:'subscription',have_via:'Second Pass',paid:null};
    const reply = method === 'PATCH' ? {...old,...change} : {...change,subscriptions:{'second pass':{monthly:1700}}};
    const path = '/games/4' + (method === 'PUT' ? '/ownership' : '');
    await run('/games/4',() => Response.json(detail));
    const page = {items:[old],total:1,total_minutes:90};
    for (const url of ['/games','/games?have=bought']) await run(url,() => Response.json(page));
    await run('/games?have=subscription,none',() => Response.json({items:[],total:0,total_minutes:0}));
    await run(path,() => Response.json(reply),method);
    const next = worker(cache);
    const read = async route => (await next(route,disconnected)).json();
    assert.deepEqual(await read('/games/4'),{...detail,...change});
    assert.deepEqual(await read('/games'),{...page,items:[{...old,...change}]});
    assert.deepEqual(await read('/games?have=bought'),{items:[],total:0,total_minutes:0});
    assert.deepEqual(await read('/games?have=subscription,none'),{...page,items:[{...old,...change}]});
  });
}

test('ownership receipts reject previews, errors, other IDs and missing fields', () => {
  const request = globalThis.vestigoGameRequests();
  const path = '/games/7/ownership';
  const change = { have: null, have_via: null, paid: 0 };
  const earlier = request('/games/7');
  assert.equal(request(path + '?dry_run=true').confirm('PUT',200,change),null);
  assert.equal(request(path).confirm('PUT',409,change),null);
  assert.equal(request(path).confirm('PUT',200,{...change,id:9}),null);
  assert.equal(request(path).confirm('PUT',200,{have:null,paid:0}),null);
  assert.equal(request(path).confirm('PUT',200,{...change,paid:'unknown'}),null);
  assert.equal(earlier.current(),true);
  const pending = request(path);
  const edit = request(path).confirm('PUT',200,change);
  assert.equal(earlier.current(),false);
  assert.equal(pending.confirm('PUT',200,change),null);
  const old = {id:7,title:'Evergreen',have:'borrowed',have_via:'Library',paid:null,minutes:35,entry_count:1,platforms:['manual']};
  assert.deepEqual(edit.update('/games/7?sessions=8',old),{...old,...change});
  assert.deepEqual(edit.update('/games?have=none',{items:[],total:0},old),{items:[{...old,...change}],total:1});
  assert.equal(edit.matches('/games/70'),false);
});

test('a restart keeps the monthly price in Settings after either save, including zero and removal', async () => {
  const cache = new Map(), run = worker(cache);
  await run('/auth/status',ok);
  const settings = {currency:'CAD',subscriptions:{}};
  await run('/settings',() => Response.json(settings));
  const read = async () => (await worker(cache)('/settings',disconnected)).json();
  const save = subscriptions => run('/subscriptions',() => Response.json({subscriptions}),'PUT');
  await save([{name:'Day Pass',monthly:9.95}]);
  assert.deepEqual(await read(),{...settings,subscriptions:{'day pass':{name:'Day Pass',monthly:995}}});
  const reply = {have:'subscription',have_via:'Day Pass',paid:null,subscriptions:{'day pass':{name:'Day Pass',monthly:0}}};
  await run('/games/2/ownership',() => Response.json(reply),'PUT');
  assert.deepEqual(await read(),{...settings,subscriptions:reply.subscriptions});
  await save([]);
  assert.deepEqual(await read(),settings);
});

test('late and invalid receipts cannot overwrite a newer shared rate', () => {
  const request = globalThis.vestigoGameRequests();
  const earlier = request('/settings');
  const old = request('/games/1/ownership');
  const rate = {name:'Pass',monthly:1250};
  const data = {have:'subscription',have_via:'Pass',paid:null,subscriptions:{pass:rate}};
  const edit = request('/games/2/ownership').confirm('PUT',200,data);
  assert.equal(earlier.current(),false);
  assert.equal(edit.matches('/settings'),true);
  assert.equal(edit.matches('/games/1'),false);
  const late = old.confirm('PUT',200,{...data,subscriptions:{}});
  assert.equal(late.matches('/games/1'),true);
  assert.equal(late.matches('/settings'),false);
  const fresh = request('/settings');
  for (const bad of [null,{},[{name:'Pass',monthly:-1}],[{name:'Pass'}]]) {
    assert.equal(request('/subscriptions').confirm('PUT',200,{subscriptions:bad}),null);
  }
  assert.equal(request('/subscriptions').confirm('PUT',409,{subscriptions:[]}),null);
  assert.equal(fresh.current(),true);
});
