import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, FakeXbl, clock, T0, HOUR, DAY } from './suite/helpers/xbox-sync-harness.js';
import { providers } from '../src/providers/index.js';

function player(options = {}) {
  const x = new FakeXbl(options);
  x.title('91', { name: 'Old favorite', minutes: 120, lastPlayed: T0 - 5 * DAY });
  return x;
}

for (const runtime of ['server', 'ios']) {
  function check(name, body) {
    test(runtime + ' • ' + name, async () => {
      const h = await setup({ runtime });
      try {
        const x = player();
        const { id } = await h.link(x);
        await body(h, x, id);
      } finally { await h.close(); }
    });
  }

  check('refuse a different Xbox owner before replacing a working key', async (h, x, id) => {
    await h.sync(id);
    const y = player({ key: 'other-player', xuid: '22222' });
    y.title('93', { minutes: 240 });
    const old = h.svc.account(id);
    const r = await h.patch('/accounts/' + id, { config: { api_key: y.key } });
    assert.equal(r.status, 409);
    assert.match(r.text, /different Xbox/i);
    assert.equal(h.svc.account(id).config.api_key, x.key);
    assert.equal(h.svc.account(id).state.xuid, old.state.xuid);
    assert.equal(h.entry(id, '93'), undefined);
    assert.equal(y.count('stats'), 0);
  });

  check('an expired legacy key without an owner cannot silently adopt another library', async (h, x, id) => {
    await h.sync(id);
    const y = player({ key: 'unrelated', xuid: '22000' });
    h.db.prepare("UPDATE accounts SET state=json_remove(state,'$.xuid') WHERE id=?").run(id);
    x.on.presence = () => Response.json({}, { status: 403 });
    const before = h.svc.account(id);
    const r = await h.patch('/accounts/' + id, { config: { api_key: y.key } });
    assert.equal(r.status, 422);
    assert.match(r.text, /original Xbox profile/);
    assert.deepEqual(h.svc.account(id).config, before.config);
    assert.equal(h.entry(id, '91').playtime_min, 120);
    assert.equal(y.count('titleHistory'), 0);
  });

  check('a rotated key must revalidate an undated, unidentified history before importing', async (h, x, id) => {
    await h.sync(id);
    const y = player({ key:'rotated' });
    assert.equal((await h.patch('/accounts/' + id, {config:{api_key:y.key}})).status, 200);
    y.on.titleHistory = () => Response.json({titles:[{titleId:'102',name:'Another library',type:'Game',devices:['XboxOne']}]});
    for (const people of [[], [{xuid:'12345'}], [{xuid:x.xuid},{xuid:'12345'}]]) {
      y.on.presence = () => Response.json({people});
      const r=await h.sync(id);
      assert.ok(r.status >= 400);
      assert.equal(h.entry(id, '102'), undefined);
      assert.equal(h.entry(id, '91').playtime_min, 120);
      assert.equal(h.svc.account(id).state.verify_xuid,x.xuid);
      assert.equal(y.count('stats'),0);
      clock.advance(2 * HOUR);
    }
    delete y.on.presence;
    delete y.on.titleHistory;
    assert.equal((await h.sync(id)).status,200);
    assert.equal(h.svc.account(id).state.verify_xuid,undefined);
    assert.equal(h.entry(id, '91').playtime_min, 120);
  });

  check('a missing identity cannot authorize a replacement', async (h, x, id) => {
    await h.sync(id);
    const y = player({ key: 'unknown-player' });
    y.on.presence = () => Response.json({ people: [] });
    const r = await h.patch('/accounts/' + id, { config: { api_key: y.key } });
    assert.ok(r.status >= 400);
    assert.equal(h.svc.account(id).config.api_key, x.key);
  });

  check('same player key refresh preserves the outstanding queue and history', async (h, x, id) => {
    await h.sync(id);
    const y = player({ key: 'replacement', xuid: x.xuid });
    h.db.prepare(`UPDATE accounts SET state=json_set(state,'$.deferred_titles',json('["91"]'),'$.deferred_since',json('{"91":null}')) WHERE id=?`).run(id);
    const r = await h.patch('/accounts/' + id, { config: { api_key: y.key } });
    assert.equal(r.status, 200, r.text);
    assert.deepEqual(h.svc.account(id).state.deferred_titles, ['91']);
    assert.equal(h.svc.account(id).state.xuid, x.xuid);
    clock.advance(2 * HOUR);
    await h.sync(id);
    assert.equal(y.count('stats'), 1);
    assert.equal(h.entry(id, '91').playtime_min, 120);
    assert.equal(h.playSessions(id).length, 0);
  });

  check('a late response cannot mutate the replacement account', async (h, x, id) => {
    await h.sync(id);
    const y = player({ key: 'replacement' });
    const waiting = Promise.withResolvers();
    const gate = Promise.withResolvers();
    x.title('99', { minutes: 240 });
    x.on.titleHistory = async () => { waiting.resolve(); await gate.promise; };
    const before = x.count('stats');
    const old = h.svc.sync(id).catch(e => e);
    await waiting.promise;
    try {
      const r = await h.patch('/accounts/' + id, { config: { api_key: y.key } });
      assert.equal(r.status, 200, r.text);
    } finally { gate.resolve(); }
    const answer = await old;
    assert.equal(h.entry(id, '99'), undefined);
    assert.equal(answer.status, 409);
    assert.equal(x.count('stats'), before, 'no follow-up calls under the expired key');
    assert.equal(h.db.prepare("SELECT COUNT(*) n FROM syncs WHERE status='running'").get().n, 0);
    assert.equal((await h.sync(id)).status, 200);
  });

  check('a rename while verifying a key wins over the old form', async (h, x, id) => {
    await h.sync(id);
    const y = player({ key: 'candidate' });
    const waiting = Promise.withResolvers();
    const gate = Promise.withResolvers();
    y.on.presence = async () => { waiting.resolve(); await gate.promise; };
    const change = h.patch('/accounts/' + id, { config: { api_key: y.key } });
    await waiting.promise;
    try {
      assert.equal((await h.patch('/accounts/' + id, { name: 'New name' })).status, 200);
    } finally { gate.resolve(); }
    assert.equal((await change).status, 409);
    assert.equal(h.svc.account(id).config.api_key, x.key);
    assert.equal(h.svc.account(id).name, 'New name');
  });

  check('a rejected stat request cannot become a zero-hour first import', async (h, x, id) => {
    x.failNext('stats', { status: 400 });
    await h.sync(id);
    assert.equal(h.lastSync(id).status, 'warning');
    assert.equal(h.entry(id, '91'), undefined);
    clock.advance(2 * HOUR);
    await h.sync(id);
    assert.equal(h.entry(id, '91')?.baseline_min, 120);
    assert.equal(h.playSessions(id).length, 0);
  });

  check('ignore a presence response containing only another profile', async (h, x, id) => {
    await h.sync(id);
    x.on.presence = () => Response.json({ people: [{ xuid: '111', devices: [{ type: 'PC', titles: [{ id: '91', name: 'Old favorite' }] }] }] });
    await h.poll(id);
    assert.equal(h.db.prepare('SELECT count(*) n FROM presence').get().n, 0);
    assert.equal(h.svc.account(id).state.xuid, x.xuid);
  });

  check('a contradictory Xbox reply leaves the open game and library intact', async (h, x, id) => {
    await h.sync(id);
    x.setPresence([{ type: 'Scarlett', titles: [{ id: '91', name: 'Old favorite', placement: 'Full' }] }]);
    await h.poll(id);
    const presence = () => h.db.prepare('SELECT * FROM presence').all();
    const before = presence();
    assert.equal(before.length, 1);
    clock.advance(5 * 60000);
    x.on.presence = () => Response.json({ people: [{ xuid: x.xuid, XUID: '2222', state: 'Offline' }] });
    await h.poll(id);
    assert.deepEqual(presence(), before);
    x.on.titleHistory = () => Response.json({ Xuid: '2222', titles: [{ titleId: '94', name: 'Different game', devices: ['XboxOne'] }] });
    assert.ok((await h.sync(id)).status >= 400);
    assert.equal(h.entry(id, '94'), undefined);
    assert.equal(h.entry(id, '91').playtime_min, 120);
    assert.equal(h.svc.account(id).state.xuid, x.xuid);
    delete x.on.presence;
    clock.advance(5 * 60000);
    await h.poll(id);
    assert.equal(presence().length, 1);
    assert.equal(presence()[0].started_at, before[0].started_at);
  });

  check('a changed profile in title history never overwrites the original', async (h, x, id) => {
    await h.sync(id);
    const xuid = x.xuid;
    x.xuid = '3333';
    x.title('94', { minutes: 180 });
    const r = await h.sync(id);
    assert.ok(r.status >= 400);
    assert.equal(h.svc.account(id).state.xuid, xuid);
    assert.equal(h.entry(id, '94'), undefined);
  });

  check('unlink and relink two editions after a rename alone', async (h, x, id) => {
    x.title('92', { name: 'Second edition', minutes: 90, lastPlayed: T0 - 4 * DAY });
    await h.sync(id);
    const game = h.entry(id, '91').game_id;
    h.db.prepare('UPDATE entries SET game_id=? WHERE account_id=?').run(game, id);
    assert.equal((await h.patch('/games/' + game, { title: 'Childhood favorite' })).status, 200);
    const removed = await h.call('DELETE', '/accounts/' + id);
    assert.equal(removed.body.kept_games, 1);
    assert.equal((await h.get('/games/' + game)).title, 'Childhood favorite');
    const again = await h.link(x);
    await h.sync(again.id);
    for (const ext of ['91', '92']) assert.equal(h.entry(again.id, ext).game_id, game);
    assert.equal((await h.get('/games/' + game)).title, 'Childhood favorite');
  });

  check('three outages stay visible and preserve first-import dating through recovery', async (h, x, id) => {
    x.title('92', { minutes: 10, lastPlayed: T0 - 12 * DAY });
    for (let i = 0; i < 3; i++) {
      x.failNext('stats', { status: 503 }, { status: 503 });
      await h.sync(id);
      clock.advance(2 * HOUR);
    }
    assert.equal(h.lastSync(id).status, 'warning');
    assert.match(h.lastSync(id).error, /confirm playtime/);
    assert.equal(h.entry(id, '91'), undefined);
    await h.sync(id);
    assert.equal(h.lastSync(id).status, 'ok');
    assert.equal(h.entry(id, '91').baseline_min, 120);
    assert.equal(h.playSessions(id).length, 0);
    await h.sync(id);
    assert.equal(h.entry(id, '91').playtime_min, 120);
  });

  check('the oldest queued game falls outside the cap during an import', async (h, x, id) => {
    const cap = providers.xbox.titleHistoryCap;
    providers.xbox.titleHistoryCap = 2;
    try {
      x.title('92', { minutes: 10, lastPlayed: T0 - DAY });
      x.on.stats = (_url, call) => call.titleId === '91' ? Response.json({}, { status: 503 }) : null;
      await h.sync(id);
      assert.deepEqual(h.svc.account(id).state.deferred_titles, ['91']);
      delete x.on.stats;
      x.title('93', { minutes: 50, lastPlayed: T0 });
      const { handle } = x;
      x.handle = async function (url, opts) {
        const reply = await handle.call(this, url, opts);
        if (!url.pathname.endsWith('/titleHistory')) return reply;
        const body = await reply.json();
        body.content.titles = body.content.titles.filter(t => t.titleId !== '91');
        return Response.json(body);
      };
      clock.advance(2 * HOUR);
      await h.sync(id);
      assert.equal(h.entry(id, '91')?.baseline_min, 120);
      assert.deepEqual(h.svc.account(id).state.deferred_titles, []);
      assert.equal(h.entry(id, '91').missing_since, null);
      await h.sync(id);
      assert.equal(h.entry(id, '91').playtime_min, 120);
      assert.equal(h.entries(id).length, 3);
    } finally { providers.xbox.titleHistoryCap = cap; }
  });
}
