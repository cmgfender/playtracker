// Notifications to a phone (ntfy, Gotify, Telegram) and alerts: what each service is sent, that a
// token goes only where it was saved for, and that only news is told, once.
import { describe, test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/server.js';
import { openDb } from '../src/db.js';
import { Settings, validateSettings } from '../src/services/settings.js';
import { Alerts, alertText, newsSince } from '../src/services/alerts.js';
import { destination, sendAlerts, sendSummary, sendWebhook } from '../src/services/webhook.js';
import { mergeGames } from '../src/services/library.js';
import { flushRollups } from '../src/services/rollup.js';
import { putSecrets, takeSecrets } from '../src/services/secrets.js';

const MIN = 60_000;
const DAY = 86_400_000;
const NOW = new Date(2026, 5, 17, 15).getTime();
const quiet = { info() {}, warn() {}, error() {}, debug() {}, scoped() { return quiet; } };
const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });
/** Records what is sent to the services; anything on this machine goes through. */
function catchSent(status = 200) {
  const sent = [];
  globalThis.fetch = async (url, o = {}) => {
    if (String(url).startsWith('http://127.0.0.1')) return realFetch(url, o);
    sent.push({ url: String(url), headers: o.headers, body: JSON.parse(o.body), redirect: o.redirect });
    return new Response('{}', { status: typeof status === 'function' ? status() : status });
  };
  return sent;
}

describe('where messages go', () => {
  test('a channel counts once it has what it needs', () => {
    assert.equal(destination({}), null);
    assert.equal(destination({ webhook_url: 'https://h' }), 'https://h');
    assert.equal(destination({ webhook_kind: 'gotify', webhook_url: 'https://g' }), null, 'no token');
    assert.equal(destination({ webhook_kind: 'telegram', webhook_token: '1:a' }), null, 'no chat');
    assert.deepEqual(destination({ webhook_kind: 'ntfy', webhook_url: 'https://ntfy.sh/t' }), { kind: 'ntfy', url: 'https://ntfy.sh/t', token: '' });
  });

  test('ntfy: JSON at the server’s root, accents kept, never over 4,096 bytes', async () => {
    const sent = catchSent();
    await sendSummary({ kind: 'ntfy', url: 'https://ntfy.sh/my-topic/', token: 'tk_1' }, {}, 'Vestigo · your week (Jun 1 – Jun 7)\n1. Pokémon — 3h');
    assert.deepEqual(sent[0], { url: 'https://ntfy.sh/', redirect: 'manual', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tk_1' },
      body: { topic: 'my-topic', title: 'Your week (Jun 1 – Jun 7)', message: '1. Pokémon — 3h' } });
    await sendAlerts({ kind: 'ntfy', url: 'https://ntfy.sh/t', token: '' }, [], 'é'.repeat(5000));
    assert.ok(Buffer.byteLength(sent[1].body.message) <= 4096);
    assert.equal(sent[1].headers.Authorization, undefined);
  });

  test('Gotify and Telegram: the token in its place, one line under the app’s name', async () => {
    const sent = catchSent();
    const sync = { account: { name: 'Me', platform: 'steam' }, error: 'Steam is down' };
    await sendWebhook({ kind: 'gotify', url: 'http://g.local:8080/', token: 'A1' }, sync);
    assert.equal(sent[0].url, 'http://g.local:8080/message');
    assert.equal(sent[0].headers['X-Gotify-Key'], 'A1');
    assert.deepEqual(sent[0].body, { title: 'Vestigo', message: 'sync failed for Me: Steam is down', priority: 5 });
    await sendWebhook({ kind: 'telegram', token: '12:ab', chat: '99' }, sync);
    assert.equal(sent[1].url, 'https://api.telegram.org/bot12:ab/sendMessage');
    assert.equal(sent[1].body.chat_id, '99');
    assert.equal(sent[1].body.text, 'Vestigo · sync failed for Me: Steam is down');
  });

  test('Apprise: its own shape, the login and the tag only when there is one, and a key with nothing saved is no success', async () => {
    const sent = catchSent();
    await sendSummary({ kind: 'apprise', url: 'http://a.local:8000/notify/me/', token: '', chat: '' }, {}, 'Vestigo · your week (Jun 1 – Jun 7)\n1. Pokémon — 3h');
    assert.deepEqual(sent[0], { url: 'http://a.local:8000/notify/me', redirect: 'manual', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: { title: 'Your week (Jun 1 – Jun 7)', body: '1. Pokémon — 3h', type: 'info', format: 'text' } });
    await sendAlerts({ kind: 'apprise', url: 'http://a.local/notify/me', token: 'joe:é', chat: 'phone' }, [], 'x');
    assert.deepEqual([sent[1].headers.Authorization, sent[1].body.tag], [`Basic ${Buffer.from('joe:é').toString('base64')}`, 'phone']);
    for (const [status, says] of [[204, /nothing is saved under this key/], [401, /login is wrong/], [424, /could not be reached, or no service has this tag/]]) {
      globalThis.fetch = async () => new Response(status === 204 ? null : '{}', { status });
      await assert.rejects(sendAlerts({ kind: 'apprise', url: 'http://a.local/notify/me', token: 'joe:SECRET', chat: '' }, [], 'x'), (e) => says.test(e.message) && !e.message.includes('SECRET'));
    }
  });

  test('a failure says what to check, and never carries the token', async () => {
    catchSent(401);
    await assert.rejects(sendAlerts({ kind: 'telegram', token: 'SECRET', chat: '1' }, [], 'x'), (e) => /bot token is wrong/.test(e.message) && !e.message.includes('SECRET'));
    globalThis.fetch = async (url) => { throw new TypeError(`fetch failed ${url}`); };
    await assert.rejects(sendAlerts({ kind: 'telegram', token: 'SECRET', chat: '1' }, [], 'x'), (e) => e.message === 'Telegram could not be reached');
  });
});

describe('settings', () => {
  test('addresses and chat ids are checked', () => {
    assert.deepEqual(validateSettings({ webhook_kind: 'ntfy', webhook_url: 'https://ntfy.sh/topic' }).errors, []);
    for (const bad of [{ webhook_kind: 'ntfy', webhook_url: 'https://ntfy.sh' }, { webhook_kind: 'pager' }, { webhook_chat: 'my chat' }, { webhook_kind: 'gotify', webhook_url: 'gotify.local' }]) assert.equal(validateSettings(bad).errors.length, 1, JSON.stringify(bad));
    assert.deepEqual(validateSettings({ webhook_chat: '-100123' }).errors, []);
  });

  test('Apprise: an address with a key, and a tag in place of a chat id', () => {
    const at = 'http://a.local:8000/notify/my-key';
    for (const good of [{ webhook_url: at }, { webhook_url: `${at}/`, webhook_chat: 'phone' }, { webhook_url: 'https://h.example/apprise/notify/k' }]) assert.deepEqual(validateSettings({ webhook_kind: 'apprise', ...good }).errors, []);
    for (const bad of [{ webhook_url: 'http://a.local:8000' }, { webhook_url: `${at}?x=1` }, { webhook_url: at, webhook_chat: '<b>' }]) assert.equal(validateSettings({ webhook_kind: 'apprise', ...bad }).errors.length, 1, JSON.stringify(bad));
  });

  test('an address that is a secret itself is shown without its private part, and stays as saved', async () => {
    const sent = catchSent();
    const { scoped: _scoped, ...log } = quiet;
    const app = createApp({ dbFile: ':memory:', password: '', log, scheduler: false });
    await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
    const call = async (method, path, body) => { const r = await realFetch(`http://127.0.0.1:${app.server.address().port}/api/v1${path}`, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }); return { status: r.status, body: await r.json() }; };
    try {
      for (const [kind, url, shown] of [
        ['webhook', 'https://discord.com/api/webhooks/1/PRIVATE', 'https://discord.com/••••••'],
        ['ntfy', 'https://ntfy.sh/PRIVATE', 'https://ntfy.sh/••••••'],
        ['apprise', 'http://apprise.local:8000/notify/PRIVATE', 'http://apprise.local:8000/••••••'],
      ]) {
        const saved = await call('PUT', '/settings', { webhook_kind: kind, webhook_url: url, webhook_token: 'a:TOKEN' });
        assert.equal(saved.status, 200, kind);
        const got = (await call('GET', '/settings')).body;
        assert.deepEqual([saved.body.webhook_url, got.webhook_url, got.webhook_ready], [shown, shown, true]);
        assert.ok(!JSON.stringify([saved.body, got]).includes('PRIVATE'), kind);
        // everything sent back as it was shown changes nothing, and a test goes to the saved address
        const before = [app.app.settings.get('webhook_url'), app.app.settings.get('webhook_token')];
        assert.equal((await call('PUT', '/settings', { webhook_kind: kind, webhook_url: shown, week_starts_on: 1 })).status, 200, kind);
        assert.deepEqual([app.app.settings.get('webhook_url'), app.app.settings.get('webhook_token')], before, kind);
        assert.equal((await call('POST', '/notifications/test', { webhook_kind: kind, webhook_url: shown })).status, 200, kind);
        assert.ok(sent.at(-1).url.startsWith(new URL(url).origin) && !sent.at(-1).url.includes('•'), kind);
        // a hidden address that is not the saved one is never taken for an address
        for (const path of ['/settings', '/notifications/test']) {
          assert.equal((await call(path === '/settings' ? 'PUT' : 'POST', path, { webhook_url: `${shown}x` })).status, 400, kind);
        }
        assert.equal((await call('PUT', '/settings', { webhook_kind: kind === 'webhook' ? 'ntfy' : 'webhook', webhook_url: shown })).status, 400, `${kind}: for another service`);
        assert.equal(app.app.settings.get('webhook_url'), url, kind);
      }
      assert.equal((await call('PUT', '/settings', { webhook_url: '' })).body.webhook_ready, false, 'it can still be cleared');
    } finally { app.close(); }
  });

  test('the token is never sent out, and another address drops it; a test saves nothing', async () => {
    const sent = catchSent();
    const { scoped: _scoped, ...log } = quiet;
    const app = createApp({ dbFile: ':memory:', password: '', log, scheduler: false });
    await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
    const call = async (method, path, body) => { const r = await realFetch(`http://127.0.0.1:${app.server.address().port}/api/v1${path}`, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }); return { status: r.status, body: await r.json() }; };
    try {
      assert.equal((await call('POST', '/notifications/test', {})).status, 400);
      const gotify = { webhook_kind: 'gotify', webhook_url: 'http://g.local', webhook_token: 'SECRET' };
      assert.equal((await call('POST', '/notifications/test', gotify)).status, 200);
      assert.equal(app.app.settings.get('webhook_url'), '', 'only tried');
      const saved = await call('PUT', '/settings', gotify);
      assert.deepEqual([saved.body.webhook_token, saved.body.webhook_token_set, saved.body.webhook_ready], [undefined, true, true]);
      assert.ok(!JSON.stringify((await call('GET', '/settings')).body).includes('SECRET'));
      assert.equal((await call('POST', '/notifications/test', { webhook_kind: 'gotify', webhook_url: 'http://g.local' })).status, 200, 'the saved token, to the saved address');
      assert.equal((await call('POST', '/notifications/test', { webhook_kind: 'gotify', webhook_url: 'http://evil.example' })).status, 400);
      const moved = await call('PUT', '/settings', { webhook_url: 'http://evil.example' });
      assert.deepEqual([moved.body.webhook_token_set, moved.body.webhook_ready], [false, false]);
      assert.ok(sent.every((x) => x.url === 'http://g.local/message'));
    } finally { app.close(); }
  });

  test('iCloud: the token stays out of the copy, and comes back only to the channel it was for', () => {
    const make = (chat) => { const db = openDb(':memory:'); new Settings(db).set({ webhook_kind: 'telegram', webhook_token: '1:SECRET', webhook_chat: chat }); return db; };
    const db = make('5');
    const taken = takeSecrets(db);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM settings WHERE value LIKE '%SECRET%'").get().n, 0);
    putSecrets(db, taken);
    assert.equal(new Settings(db).get('webhook_token'), '1:SECRET');
    const other = make('5');
    const taken2 = takeSecrets(other);
    new Settings(other).set({ webhook_chat: '6' });
    putSecrets(other, taken2);
    assert.equal(new Settings(other).get('webhook_token'), '');
  });
});

describe('alerts', () => {
  function world(set = {}) {
    const db = openDb(':memory:');
    const settings = new Settings(db);
    settings.set({ webhook_url: 'https://hooks.example.test/x', ...set });
    let n = 0;
    const game = (title, unlocks, { platform = 'steam', grade = null, total = unlocks.length } = {}) => {
      const id = Number(db.prepare('INSERT INTO games(title, norm_title, created_at, updated_at) VALUES (?, ?, ?, 0)').run(title, title.toLowerCase(), ++n).lastInsertRowid);
      const entry = Number(db.prepare('INSERT INTO entries(game_id, platform, ext_id, title, playtime_min, first_seen_at, last_synced_at) VALUES (?, ?, ?, ?, 0, 0, 0)').run(id, platform, String(++n), title).lastInsertRowid);
      const ins = db.prepare('INSERT INTO achievements(entry_id, ach_id, name, unlocked, unlocked_at, grade, first_seen_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 0, 0)');
      for (let i = 0; i < total; i++) ins.run(entry, `a${i}`, `A${i}`, unlocks[i] ? 1 : 0, unlocks[i] ?? null, grade);
      return { id, entry };
    };
    const sent = []; let fail = false;
    const alerts = new Alerts({ db, settings, log: quiet, send: async (to, items, text) => { if (fail) throw new Error('down'); sent.push({ to, items, text }); } });
    const finish = (g, at) => db.prepare('UPDATE achievements SET unlocked = 1, unlocked_at = ? WHERE entry_id = ? AND unlocked = 0').run(at, g.entry);
    return { db, settings, game, finish, sent, alerts, setFail: (v) => { fail = v; } };
  }
  const done = (w) => w.sent.flatMap((s) => s.items).filter((x) => x.type === 'completed').map((x) => x.text);

  test('a game finished after alerts were turned on is told once; years of finished games are not', async () => {
    const w = world();
    w.game('Old', [NOW - 900 * DAY]);
    w.game('This morning', [NOW - 3 * 3600_000]);
    const g = w.game('Hades', [NOW - DAY], { total: 3 });
    assert.equal(await w.alerts.tick(NOW), false, 'the first look only remembers');
    w.finish(g, NOW + 30 * MIN);
    assert.equal(await w.alerts.tick(NOW + 60 * MIN), true);
    assert.deepEqual(done(w), ['100% in Hades: all 3 achievements']);
    w.db.prepare("UPDATE games SET notes = 'x'").run();
    await w.alerts.tick(NOW + 90 * MIN);
    // an import brings a game finished long ago
    w.game('Imported', [NOW - 400 * DAY]);
    await w.alerts.tick(NOW + 120 * MIN);
    assert.equal(done(w).length, 1);
    assert.equal(w.sent[0].to, 'https://hooks.example.test/x');
  });

  test('two people on one platform: each finish is told, and says whose; another platform’s is not told again', async () => {
    const w = world();
    const g = w.game('Hades', [NOW - DAY], { platform: 'psn', total: 2 });
    const account = (platform, name) => Number(w.db.prepare("INSERT INTO accounts(platform, name, created_at, config, state) VALUES (?, ?, 0, '{}', '{}')").run(platform, name).lastInsertRowid);
    const copy = (platform, id) => {
      const entry = Number(w.db.prepare("INSERT INTO entries(game_id, account_id, platform, ext_id, title, playtime_min, first_seen_at, last_synced_at) VALUES (?, ?, ?, ?, 'Hades', 0, 0, 0)").run(g.id, id, platform, `c${id}`).lastInsertRowid);
      for (const a of ['a0', 'a1']) w.db.prepare("INSERT INTO achievements(entry_id, ach_id, name, unlocked, first_seen_at, updated_at) VALUES (?, ?, ?, 0, 0, 0)").run(entry, a, a);
      return { entry };
    };
    w.db.prepare('UPDATE entries SET account_id = ? WHERE id = ?').run(account('psn', 'Ann'), g.entry);
    await w.alerts.tick(NOW);
    w.finish(g, NOW + MIN);
    await w.alerts.tick(NOW + 2 * MIN);
    assert.deepEqual(done(w), ['100% in Hades: all 2 achievements'], 'one account needs no name');
    // a second account connected later: hers is not told again under its new wording
    const ben = copy('psn', account('psn', 'Ben'));
    const other = copy('steam', account('steam', 'Mine'));
    await w.alerts.tick(NOW + 3 * MIN);
    assert.equal(done(w).length, 1);
    w.finish(ben, NOW + 4 * MIN);
    await w.alerts.tick(NOW + 5 * MIN);
    assert.deepEqual(done(w).slice(1), ['100% in Hades (Ben): all 2 achievements']);
    w.finish(other, NOW + 6 * MIN);
    await w.alerts.tick(NOW + 7 * MIN);
    await w.alerts.tick(NOW + 8 * MIN);
    assert.equal(done(w).length, 2);
  });

  test('merging the finished game into another record does not tell it again', async () => {
    const w = world();
    const keep = w.game('Hades (Steam)', [], { total: 0 });
    const g = w.game('Hades', [NOW - DAY], { total: 3 });
    await w.alerts.tick(NOW);
    w.finish(g, NOW + 30 * MIN);
    await w.alerts.tick(NOW + 60 * MIN);
    mergeGames(w.db, keep.id, [g.id]);
    await w.alerts.tick(NOW + 90 * MIN);
    assert.equal(done(w).length, 1);
    // another game finished after that is still news
    const other = w.game('Celeste', [NOW - DAY], { total: 2 });
    assert.equal(other.id, g.id, 'the number of the one merged away is used again');
    w.finish(other, NOW + 100 * MIN);
    await w.alerts.tick(NOW + 120 * MIN);
    assert.equal(done(w).length, 2);
    const first = w.sent.flatMap((s) => s.items).filter((x) => /first completed/.test(x.text));
    assert.equal(first.length, 1, 'nor its milestone');
  });

  test('a message that fails is tried again later, and nothing is lost', async () => {
    const w = world();
    const g = w.game('Hades', [NOW - DAY], { total: 2 });
    await w.alerts.tick(NOW);
    w.finish(g, NOW + MIN);
    w.setFail(true);
    await w.alerts.tick(NOW + 2 * MIN);
    w.setFail(false);
    await w.alerts.tick(NOW + 3 * MIN);
    assert.equal(w.sent.length, 0, 'not at once');
    await w.alerts.tick(NOW + 8 * MIN);
    assert.equal(done(w).length, 1);
  });

  test('a kind turned off is not sent, nor sent late; nowhere to send starts over', async () => {
    const w = world({ alert_completed: false });
    const g = w.game('Hades', [NOW - DAY], { total: 2 });
    await w.alerts.tick(NOW);
    w.finish(g, NOW + MIN);
    await w.alerts.tick(NOW + 2 * MIN);
    w.settings.set({ alert_completed: true });
    await w.alerts.tick(NOW + 4 * MIN);
    assert.deepEqual(done(w), []);
    w.settings.set({ webhook_url: '' });
    await w.alerts.tick(NOW + 5 * MIN);
    assert.equal(w.settings.get('alerts_state'), null);
  });

  test('a PlayStation sign-in: a week ahead, once for each end date, also when alerts are new', async () => {
    const w = world();
    const state = (ends) => JSON.stringify({ refresh_token: 'r', refresh_expires_at: ends });
    w.db.prepare("INSERT INTO accounts(platform, name, created_at, enabled, config, state) VALUES ('psn', 'My PSN', 0, 1, '{}', ?)").run(state(NOW + 20 * DAY));
    await w.alerts.tick(NOW);
    await w.alerts.tick(NOW + MIN);
    assert.equal(w.sent.length, 0);
    await w.alerts.tick(NOW + 14 * DAY);
    await w.alerts.tick(NOW + 15 * DAY);
    assert.equal(w.sent.length, 1);
    assert.match(w.sent[0].text, /^The sign-in for My PSN ends on Tuesday, July 7\. Renew it in Accounts/);
    w.db.prepare('UPDATE accounts SET state = ?').run(state(NOW + 80 * DAY));
    await w.alerts.tick(NOW + 74 * DAY);
    assert.equal(w.sent.length, 2, 'the renewed one ends too');
  });

  test('no sign-in alert once it has ended, over a week ahead, for an account that is off, or with nothing to renew', () => {
    const w = world();
    const set = (state, enabled = 1) => {
      w.db.prepare('DELETE FROM accounts').run();
      w.db.prepare("INSERT INTO accounts(platform, name, created_at, enabled, config, state) VALUES ('psn', 'My PSN', 0, ?, '{}', ?)").run(enabled, JSON.stringify(state));
      return newsSince(w.db, NOW, NOW).filter((x) => x.type === 'sign_in').length;
    };
    const ends = (at) => ({ refresh_token: 'r', refresh_expires_at: at });
    assert.equal(set(ends(NOW + 7 * DAY)), 1);
    assert.equal(set(ends(NOW + 7 * DAY + MIN)), 0);
    assert.equal(set(ends(NOW)), 0);
    assert.equal(set(ends(NOW - DAY)), 0);
    assert.equal(set(ends(NOW + DAY), 0), 0);
    assert.equal(set({ refresh_expires_at: NOW + DAY }), 0);
    assert.equal(set(ends('soon')), 0);
  });

  test('a milestone reached on a known day is news; one an import dates years back is not', () => {
    const w = world();
    const add = (g, at, minutes) => w.db.prepare("INSERT INTO sessions(entry_id, source, kind, minutes, started_at, ended_at, window_start, window_end, created_at) VALUES (?, 'manual', 'play', ?, ?, ?, ?, ?, ?)").run(g.entry, minutes, at, at + minutes * MIN, at, at + minutes * MIN, at);
    const g = w.game('Hades', []);
    const old = w.game('Doom', []);
    add(old, NOW - 1000 * DAY, 300);
    add(g, NOW - DAY, 400);
    w.db.prepare('UPDATE entries SET playtime_min = CASE id WHEN ? THEN 400 ELSE 300 END').run(g.entry);
    flushRollups(w.db);
    const news = newsSince(w.db, NOW - 2 * DAY, NOW).filter((x) => x.type === 'milestone');
    assert.deepEqual(news.map((x) => [x.key, x.text, x.day]), [['milestone:hours:10', 'Milestone: 10 hours of play', '2026-06-16']]);
    assert.deepEqual(newsSince(w.db, NOW, NOW).filter((x) => x.type === 'milestone'), []);
  });

  test('a game you hid is never named', () => {
    const w = world();
    const g = w.game('Private', [NOW - DAY]);
    w.db.prepare("INSERT INTO sessions(entry_id, source, kind, minutes, started_at, ended_at, window_start, window_end, created_at) VALUES (?, 'manual', 'play', 6600, ?, ?, ?, ?, ?)")
      .run(g.entry, NOW - 5 * DAY, NOW - DAY / 2, NOW - 5 * DAY, NOW - DAY / 2, NOW);
    w.db.prepare('UPDATE entries SET playtime_min = 6600').run();
    flushRollups(w.db);
    const named = () => newsSince(w.db, NOW - 6 * DAY, NOW).filter((x) => /Private/.test(x.text)).map((x) => x.type);
    assert.deepEqual([...new Set(named())].sort(), ['completed', 'milestone']);
    w.db.prepare('UPDATE games SET hidden = 1').run();
    assert.deepEqual(named(), []);
  });

  test('many at once are one message', () => {
    assert.equal(alertText(Array.from({ length: 10 }, (_, i) => ({ text: `n${i}` }))).split('\n').at(-1), 'and 2 more');
  });
});
