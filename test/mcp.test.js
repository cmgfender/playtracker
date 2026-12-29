// The MCP endpoint (src/api/mcp.js, mcp-tools.js): both eras of the protocol, its keys, what each tool answers.
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { startApp, addGame, logSession, HOUR, DAY } from './suite/helpers/sessions-stats-harness.js';
import { MCP_VERSIONS } from '../src/api/mcp.js';

const MODERN = '2026-07-28';
const META = { 'io.modelcontextprotocol/protocolVersion': MODERN, 'io.modelcontextprotocol/clientCapabilities': {} };

describe('MCP', () => {
  let h; let origin; let read; let write; const id = {};
  const post = async (body, { key = read, headers = {}, at = '/mcp' } = {}) => {
    const r = await fetch(origin + at, { method: 'POST', headers: { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}), ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
    const t = await r.text();
    return { status: r.status, headers: r.headers, body: t ? JSON.parse(t) : null };
  };
  const legacy = (method, params, more) => post({ jsonrpc: '2.0', id: 1, method, params }, more);
  const modern = (method, params = {}, { headers = {}, meta = META, ...more } = {}) => post({ jsonrpc: '2.0', id: 'a', method, params: { ...params, _meta: meta } }, {
    headers: { 'mcp-protocol-version': MODERN, 'mcp-method': method, ...(params.name ? { 'mcp-name': params.name } : {}), ...headers }, ...more,
  });
  const run = async (name, args, key = read) => {
    const { body } = await legacy('tools/call', { name, arguments: args }, { key });
    assert.ok(body.result, JSON.stringify(body));
    const text = body.result.content[0].text;
    return body.result.isError ? { error: text } : JSON.parse(text);
  };
  const makeKey = async (scope) => (await h.post('/tokens', { name: scope, scope })).token;

  before(async () => {
    h = await startApp();
    origin = h.base.replace(/\/api\/v1.*$/, '');
    read = await makeKey('mcp'); write = await makeKey('mcp-write');
    const now = Date.now();
    id.hades = await addGame(h, 'Hades'); id.secret = await addGame(h, 'Zanzibar Nights'); id.ii = await addGame(h, 'Hades II');
    await logSession(h, id.hades, now - 2 * DAY, 90, { note: 'PRIVATE-NOTE' });
    await logSession(h, id.secret, now - 3 * DAY, 300);
    await logSession(h, id.ii, now - 4 * DAY, 45);
    await h.patch(`/games/${id.hades}`, { status: 'beaten', rating: 9, notes: 'PRIVATE-NOTE' });
    await h.patch(`/games/${id.secret}`, { status: 'completed', rating: 10, favorite: true, hidden: true });
  });
  after(() => h.close());

  test('closed without a key made for it, and that key opens nothing else', async () => {
    const full = await makeKey('full'); const stats = await makeKey('read');
    for (const key of [null, 'vg_wrong', full, stats]) {
      const r = await legacy('tools/list', {}, { key });
      assert.equal(r.status, 401);
      assert.match(r.headers.get('www-authenticate'), /^Bearer/);
    }
    assert.equal((await legacy('tools/list', {}, { key: null, at: `/mcp?api_key=${read}` })).status, 401);
    assert.equal((await fetch(`${origin}/.well-known/oauth-protected-resource/mcp`)).status, 404);
    for (const method of ['GET', 'DELETE']) {
      const r = await fetch(`${origin}/mcp`, { method, headers: { authorization: `Bearer ${read}` } });
      assert.equal(r.status, 405); assert.equal(r.headers.get('allow'), 'POST');
    }
  });

  test('another site\'s page is refused, this server\'s own is not', async () => {
    assert.equal((await legacy('ping', {}, { headers: { origin: 'https://evil.example' } })).status, 403);
    assert.equal((await legacy('ping', {}, { headers: { origin: 'null' } })).status, 403);
    assert.equal((await legacy('ping', {}, { headers: { origin } })).status, 200);
  });

  test('the versions that open with initialize', async () => {
    for (const v of ['2025-03-26', '2025-06-18', '2025-11-25']) {
      const { body } = await legacy('initialize', { protocolVersion: v, capabilities: {}, clientInfo: { name: 't', version: '1' } });
      assert.equal(body.result.protocolVersion, v);
      assert.deepEqual(body.result.capabilities, { tools: {} });
      assert.equal(body.result.serverInfo.version, h.inst.app.version);
      assert.equal('resultType' in body.result, false);
    }
    assert.equal((await legacy('initialize', { protocolVersion: '1999-01-01' })).body.result.protocolVersion, '2025-11-25');
    const said = await post({ jsonrpc: '2.0', method: 'notifications/initialized' });
    assert.deepEqual([said.status, said.body], [202, null]);
    assert.deepEqual((await legacy('ping')).body.result, {});
    assert.equal((await legacy('resources/list')).body.error.code, -32601);
    // several in one body, for 2025-03-26 alone
    const two = [{ jsonrpc: '2.0', id: 1, method: 'ping' }, { jsonrpc: '2.0', method: 'notifications/x' }, { jsonrpc: '2.0', id: 2, method: 'ping' }];
    assert.deepEqual((await post(two)).body.map((m) => m.id), [1, 2]);
    assert.equal((await post(two, { headers: { 'mcp-protocol-version': '2025-06-18' } })).status, 400);
    assert.equal((await post(Array(21).fill(two[0]))).status, 400);
  });

  test('2026-07-28: each request says its version, in the header and the body', async () => {
    const found = await modern('server/discover');
    assert.equal(found.status, 200);
    assert.deepEqual(found.body.result.supportedVersions, MCP_VERSIONS);
    assert.equal(found.body.result.resultType, 'complete');
    const list = (await modern('tools/list')).body.result;
    assert.ok(list.ttlMs > 0 && list.cacheScope === 'private' && list._meta['io.modelcontextprotocol/serverInfo'].name);
    assert.equal((await modern('tools/call', { name: 'library_overview' })).body.result.isError, false);
    const coded = `=?base64?${Buffer.from('library_overview').toString('base64')}?=`;
    assert.equal((await modern('tools/call', { name: 'library_overview' }, { headers: { 'mcp-name': coded } })).status, 200);
    const code = (r) => [r.status, r.body.error.code];
    assert.deepEqual(code(await modern('tools/list', {}, { headers: { 'mcp-method': 'tools/call' } })), [400, -32020]);
    assert.deepEqual(code(await modern('tools/call', { name: 'records' }, { headers: { 'mcp-name': 'series' } })), [400, -32020]);
    assert.deepEqual(code(await post({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: { _meta: META } })), [400, -32020]);
    assert.deepEqual(code(await modern('tools/list', {}, { meta: { 'io.modelcontextprotocol/protocolVersion': MODERN } })), [400, -32602]);
    const old = await modern('tools/list', {}, { headers: { 'mcp-protocol-version': '2030-01-01' }, meta: { ...META, 'io.modelcontextprotocol/protocolVersion': '2030-01-01' } });
    assert.deepEqual(code(old), [400, -32022]);
    assert.deepEqual(old.body.error.data, { supported: MCP_VERSIONS, requested: '2030-01-01' });
    assert.deepEqual(code(await modern('ping')), [404, -32601]);
    assert.deepEqual(code(await modern('tools/call', { name: 'nope' })), [400, -32602]);
  });

  test('what is not a request', async () => {
    assert.deepEqual((await post('{')).body.error.code, -32700);
    for (const bad of [1, null, {}, { jsonrpc: '2.0', id: {}, method: 'ping' }, []]) assert.equal((await post(bad)).status, 400, JSON.stringify(bad));
    assert.equal((await post(JSON.stringify({ x: 'y'.repeat(300_000) }))).status, 413);
    // (a key is asked for before anything is read)
    const status = await new Promise((resolve, reject) => {
      const q = http.request(`${origin}/mcp`, { method: 'POST', headers: { 'content-length': 50_000_000 } }, (r) => { resolve(r.statusCode); q.destroy(); });
      q.on('error', reject); q.write('x');
    });
    assert.equal(status, 401);
    assert.equal((await legacy('ping')).status, 200);
  });

  test('every tool that reads answers, and never names a hidden game or shows a note', async () => {
    const { tools } = (await legacy('tools/list')).body.result;
    assert.ok(tools.every((t) => t.annotations.readOnlyHint && t.inputSchema.additionalProperties === false && /^[a-z_]+$/.test(t.name)));
    const asked = { get_game: [{ game: 'Hades' }, { game_id: id.ii }], achievements: [{}, { game: 'Hades' }], play_stats: [{}, { range: 'all' }, { range: 'year', group: 'week', game: 'Hades' }], list_sessions: [{}, { game_id: id.hades }], search_games: [{}, { query: 'zanzibar' }, { favorite: true }, { status: 'completed' }], series: [{}, { name: 'Hades' }], what_should_i_play: [{}, { minutes: 60, mode: 'keep', count: 10 }] };
    for (const t of tools) {
      for (const args of asked[t.name] || [{}]) {
        const out = JSON.stringify(await run(t.name, args));
        assert.ok(!out.includes('"error"'), `${t.name} ${out}`);
        assert.doesNotMatch(out, /Zanzibar|PRIVATE-NOTE|token|api_key/i, t.name);
        assert.doesNotMatch(out, /\d{13}(?!:)/, `${t.name} says times as dates`);
      }
    }
    for (const args of [{ game: 'Zanzibar Nights' }, { game_id: id.secret }]) {
      const { error } = await run('get_game', args);
      assert.ok(error);
    }
  });

  test('a hidden game is not named beside another one of its series either', async () => {
    const own = await startApp();
    try {
      const at = own.base.replace(/\/api\/v1.*$/, ''); const key = (await own.post('/tokens', { name: 'mcp', scope: 'mcp' })).token;
      const ask = async (name, args) => {
        const r = await fetch(`${at}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) });
        return JSON.parse((await r.json()).result.content[0].text);
      };
      const first = await addGame(own, 'Mass Effect'); const second = await addGame(own, 'Mass Effect 2'); await addGame(own, 'Mass Effect 3'); const only = await addGame(own, 'Portal 2');
      await logSession(own, first, Date.now() - 2 * DAY, 90); await own.patch(`/games/${first}`, { status: 'beaten' });
      const reasons = async () => (await ask('what_should_i_play', { count: 10 })).picks.flatMap((p) => p.reasons).join('; ');
      assert.equal((await ask('get_game', { game_id: first })).series.next, 'Mass Effect 2');
      assert.match(await reasons(), /Mass Effect 2 came before it/);
      for (const game of [second, only]) await own.patch(`/games/${game}`, { hidden: true });
      assert.equal((await ask('get_game', { game_id: first })).series.next, undefined);
      assert.doesNotMatch(await reasons(), /Mass Effect 2/);
      const list = await ask('series', {});
      assert.deepEqual(list.series.map((f) => [f.name, f.next]), [['Mass Effect', null]], 'nor a series all of whose games are hidden');
      assert.doesNotMatch(JSON.stringify(await ask('series', { name: 'Mass Effect' })), /Mass Effect 2/);
      // five series played, the fifth known only by a hidden game: counted, and not named by its trophy
      for (const [i, title] of ['Halo Infinite', 'Forza Horizon 5', 'Hollow Knight', 'Hades'].entries()) {
        const g = await addGame(own, title);
        await logSession(own, g, Date.now() - (1.8 - i * 0.3) * DAY, 60);
        if (title === 'Hades') await own.patch(`/games/${g}`, { hidden: true });
      }
      const fifth = async (q) => (await own.get(`/stats/milestones?all=true${q}`)).reached.filter((m) => m.kind === 'series').map((m) => m.text);
      assert.deepEqual(await fifth(''), ['Your 5th series: Hades'], 'your own page says it');
      assert.deepEqual(await fifth('&hidden=unnamed'), []);
      assert.doesNotMatch(JSON.stringify(await ask('milestones', { limit: 50 })), /Hades/);
    } finally { await own.close(); }
  });

  test('the numbers are the library\'s', async () => {
    const o = await run('library_overview', {});
    const l = await h.get('/stats/lifetime');
    assert.equal(o.minutes, l.total_minutes);
    const g = await run('get_game', { game: 'hades' });
    assert.deepEqual([g.game_id, g.minutes, g.status, g.rating], [id.hades, 90, 'beaten', 9]);
    const s = await run('list_sessions', { game: 'Hades' });
    assert.equal(s.sessions.length, 1);
    assert.equal(s.sessions[0].minutes, 90);
    assert.match(s.sessions[0].start, /^\d{4}-\d\d-\d\d \d\d:\d\d$/);
    const all = []; let next;
    do { const p = await run('list_sessions', { limit: 1, after: next }); all.push(...p.sessions); next = p.next || undefined; } while (next);
    assert.deepEqual(all.map((x) => x.game_id), [id.hades, id.ii], 'read on to the end');
  });

  test('wrong arguments are said, not guessed at', async () => {
    for (const [name, args, says] of [
      ['play_stats', { range: '5x' }, /range is not in the right form/], ['play_stats', { days: 5 }, /Unknown argument: days/],
      ['search_games', { limit: 0 }, /limit must be from 1 to 50/], ['search_games', { limit: '5' }, /whole number/], ['search_games', { status: 'done' }, /one of/],
      ['list_sessions', { from: '2026-02-31' }, /from is not a day that exists/], ['list_sessions', { to: '2026-13-01' }, /to is not a day that exists/],
      ['get_game', {}, /game or game_id is required/], ['get_game', { game: 'Qwertyuiop' }, /No game called/], ['get_game', { game: 'x'.repeat(201) }, /too long/],
    ]) assert.match((await run(name, args)).error || '', says);
    assert.equal((await legacy('tools/call', { name: 'constructor' })).body.error.code, -32602);
  });

  test('changes need a key that may make them; a repeat is not counted twice; each can be undone', async () => {
    const names = async (key) => (await legacy('tools/list', {}, { key })).body.result.tools.map((t) => t.name);
    assert.deepEqual((await names(write)).filter((n) => n === 'log_play' || n === 'update_game'), ['log_play', 'update_game']);
    assert.ok(!(await names(read)).some((n) => n === 'log_play' || n === 'update_game'));
    assert.equal((await legacy('tools/call', { name: 'log_play', arguments: { game: 'Hades', minutes: 5 } })).body.error.code, -32602);

    const listed = (await legacy('tools/list', {}, { key: write })).body.result.tools;
    assert.deepEqual(listed.find((t) => t.name === 'log_play').inputSchema.required, ['minutes'], 'said in the list, not only when it is missing');

    const changes = async () => { const c = await h.get('/changes'); return Array.isArray(c) ? c : c.items; };
    const before = new Set((await changes()).map((c) => c.id));
    const minutes = async () => (await h.get(`/games/${id.ii}`)).minutes;
    const was = await minutes();
    const t = new Date(Date.now() - 5 * HOUR); const p = (n) => String(n).padStart(2, '0');
    const args = { game_id: id.ii, minutes: 30, ended_at: `${t.getFullYear()}-${p(t.getMonth() + 1)}-${p(t.getDate())}T${p(t.getHours())}:${p(t.getMinutes())}` };
    assert.equal((await run('log_play', args, write)).saved, true);
    assert.match((await run('log_play', args, write)).error, /logged at that time already/);
    assert.equal(await minutes(), was + 30);
    assert.match((await run('log_play', { game: 'Hades' }, write)).error, /minutes is required/);
    assert.match((await run('log_play', { game: 'Hades', minutes: 5, ended_at: '2026-02-31T10:00' }, write)).error, /not a day that exists/);

    const set = await run('update_game', { game_id: id.ii, status: 'playing', rating: 7 }, write);
    assert.deepEqual([set.status, set.rating], ['playing', 7]);
    assert.ok((await run('update_game', { game_id: id.secret, status: 'playing' }, write)).error);
    const items = (await changes()).filter((c) => !before.has(c.id));
    assert.ok(items.length >= 2, 'both are in Recent fixes');
    for (const c of items) await h.post(`/changes/${c.id}/undo`, {});
    assert.equal(await minutes(), was);
    const back = await h.get(`/games/${id.ii}`);
    assert.deepEqual([back.status, back.rating], ['unset', null]);
  });

  test('a key that is revoked, or that a new password ends, stops at once', async () => {
    const gone = await makeKey('mcp');
    assert.equal((await legacy('ping', {}, { key: gone })).status, 200);
    const row = (await h.get('/tokens')).find((t) => t.scope === 'mcp' && gone.startsWith(t.prefix));
    assert.ok(row.last_used_at);
    await h.del(`/tokens/${row.id}`);
    assert.equal((await legacy('ping', {}, { key: gone })).status, 401);
    const { auth } = h.inst.app;
    auth.setPassword('first-password'); auth.setPassword('second-password');
    assert.equal((await legacy('ping', {}, { key: write })).status, 401);
    assert.equal((await legacy('ping')).status, 200, 'reading goes on');
    for (const at of ['/api/v1/games', '/metrics']) assert.equal((await fetch(origin + at, { headers: { authorization: `Bearer ${read}` } })).status, 401, at);
  });
});
