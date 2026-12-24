// Several accounts on one platform. A fresh token looks like a new account until the platform says whose
// it is: the same person's is refused before anything is counted, another person's is an account of its own,
// and a renewal with another person's sign-in never reaches the hours that are here.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, guardNetwork, restoreNetwork } from './suite/helpers/sessions-stats-harness.js';

const DAY = 86_400_000;
const jwt = (o) => `h.${Buffer.from(JSON.stringify(o)).toString('base64url')}.s`;
const iso = (days) => new Date(Date.now() - days * DAY).toISOString();
// a sign-in is "<person>-<which>": each one is a token nobody has seen before
const people = {
  anna: { psn: '1001', nintendo: 'a1b2', xbox: '2533001', minutes: { Hades: 600, Celeste: 90 } },
  ben: { psn: '1002', nintendo: 'c3d4', xbox: '2533002', minutes: { Hades: 1200, Tunic: 300 } },
  cleo: { psn: '1003', nintendo: 'e5f6', xbox: '2533003', minutes: { Hades: 600 } },
};
const IDS = { Hades: '1001', Celeste: '1002', Tunic: '1003' };
const who = (token) => people[token.split('-')[0]];
let h; let real; let down = null; let silent = false;

async function psn(u, o) {
  const form = new URLSearchParams(o.body);
  if (u.pathname.endsWith('/authorize')) return new Response(null, { status: 302, headers: { location: `com.scee.psxandroid.scecompcall://redirect?code=${String(o.headers.Cookie).split('npsso=')[1].split(';')[0]}` } });
  if (u.pathname.endsWith('/token')) {
    const name = form.get('code') || form.get('refresh_token');
    return Response.json({ access_token: jwt(silent ? {} : { sub: who(name).psn, n: name }), expires_in: 3600, refresh_token: name, refresh_token_expires_in: 5_000_000 });
  }
  const { sub } = JSON.parse(Buffer.from(o.headers.Authorization.split('.')[1], 'base64url'));
  const me = Object.values(people).find((p) => p.psn === sub);
  if (u.pathname.includes('gamelist')) return Response.json({ titles: Object.entries(me.minutes).map(([name, m]) => ({ titleId: `PPSA0${IDS[name]}_00`, name, category: 'ps5_native_game', playDuration: `PT${m}M`, playCount: 5, firstPlayedDateTime: iso(90), lastPlayedDateTime: iso(1) })), totalItemCount: Object.keys(me.minutes).length });
  if (u.pathname.endsWith('/profiles')) return Response.json({ onlineId: `${Object.keys(people).find((k) => people[k] === me)}_ps` });
  if (u.pathname.includes('trophyTitles')) return Response.json({ titles: [] });
  return Response.json({ basicPresence: { primaryPlatformInfo: { onlineStatus: 'offline' } } });
}
function nintendo(u, o) {
  if (u.pathname.endsWith('/api/token')) { const t = JSON.parse(o.body).session_token; return Response.json({ access_token: t, id_token: silent ? 'ID' : jwt({ sub: who(t).nintendo }), expires_in: 900 }); }
  const me = who(o.headers.Authorization.split(' ')[1]);
  if (u.pathname.endsWith('/users/me')) return Response.json({ id: me.nintendo, nickname: 'x' });
  return Response.json({ playHistories: Object.entries(me.minutes).map(([name, m]) => ({ titleId: `0100${IDS[name]}00000000`, titleName: name, platform: 'HAC', firstPlayedAt: iso(90), lastPlayedAt: iso(1), totalPlayedDays: 9, totalPlayedMinutes: m })), recentPlayHistories: [], hiddenTitleList: [] });
}
function xbox(u, o) {
  const me = who(o.headers['X-Authorization']);
  if (u.pathname.endsWith('/presence')) return Response.json([{ xuid: me.xbox, state: 'Offline' }]);
  if (u.pathname.endsWith('/account')) return Response.json({ profileUsers: [{ id: me.xbox, settings: [{ id: 'Gamertag', value: `${Object.keys(people).find((k) => people[k] === me)} XL` }] }] });
  if (u.pathname.endsWith('/player/titleHistory')) return Response.json({ ...(silent ? {} : { xuid: me.xbox }), titles: Object.keys(me.minutes).map((name) => ({ titleId: IDS[name], name, devices: ['XboxSeries'], titleHistory: { lastTimePlayed: iso(1) } })) });
  if (u.pathname.includes('/achievements/stats/') || u.pathname.includes('stats')) {
    const id = u.pathname.split('/').pop(); const name = Object.keys(IDS).find((k) => IDS[k] === id);
    const ids = name ? [id] : (JSON.parse(o.body || '{}').groups || JSON.parse(o.body || '{}').stats || []).map((g) => g.titleId);
    return Response.json({ groups: [], statlistscollection: [{ arrangebyfield: 'xuid', arrangebyfieldid: me.xbox, stats: ids.map((t) => ({ name: 'MinutesPlayed', titleid: String(t), type: 'Integer', value: String(me.minutes[Object.keys(IDS).find((k) => IDS[k] === String(t))] ?? 0) })) }] });
  }
  return Response.json({}, { status: 404 });
}

before(async () => {
  guardNetwork(); h = await startApp(); real = globalThis.fetch;
  globalThis.fetch = async (url, o) => {
    const u = new URL(url);
    if (down && u.pathname.endsWith(down)) return new Response('down', { status: 503 });
    if (u.host.endsWith('sony.com') || u.host.endsWith('playstation.com')) return psn(u, o);
    if (u.host.endsWith('nintendo.com')) return nintendo(u, o);
    if (u.host === 'xbl.io' || u.host.endsWith('xbl.io')) return xbox(u, o);
    return real(url, o);
  };
});
after(async () => { globalThis.fetch = real; await h?.close(); restoreNetwork(); });

const FIELD = { psn: 'npsso', nintendo: 'session_token', xbox: 'api_key' };
const LABEL = { psn: 'PlayStation', nintendo: 'Nintendo', xbox: 'Xbox' };
const cfg = (platform, token) => ({ [FIELD[platform]]: `${token}-${'x'.repeat(40)}` });
const sync = async (id) => { try { await h.inst.app.sync.sync(id); return null; } catch (err) { return err.message; } };
const add = async (platform, token, name = token) => (await h.post('/accounts', { platform, name, config: cfg(platform, token), sync: false })).id;
const hours = (id) => Object.fromEntries(h.db.prepare('SELECT title, playtime_min FROM entries WHERE account_id = ? ORDER BY title').all(id).map((r) => [r.title, r.playtime_min]));
const total = () => h.db.prepare('SELECT COALESCE(SUM(playtime_min), 0) m FROM entries').get().m;
const wipe = async () => { for (const a of h.db.prepare('SELECT id FROM accounts').all()) await h.del(`/accounts/${a.id}`); };

for (const platform of ['psn', 'nintendo', 'xbox']) {
  test(`${LABEL[platform]}: three people are three accounts; one of them again is refused before anything counts`, async (t) => {
    t.after(wipe);
    const [a, b, c] = [await add(platform, 'anna-1'), await add(platform, 'ben-1'), await add(platform, 'cleo-1')];
    assert.deepEqual(await Promise.all([a, b, c].map(sync)), [null, null, null]);
    assert.deepEqual([a, b, c].map(hours), [{ Celeste: 90, Hades: 600 }, { Hades: 1200, Tunic: 300 }, { Hades: 600 }]);
    const again = await add(platform, 'anna-2');
    assert.match(await sync(again), new RegExp(`This is the ${LABEL[platform]} account already connected as “anna-1”`));
    assert.deepEqual(hours(again), {});
    assert.equal(total(), 2790);
    // a check of the form says it before an account is made; a new token for the same person is a renewal
    const check = (token, account_id) => h.call('POST', '/accounts/test', { platform, config: cfg(platform, token), account_id });
    assert.equal((await check('ben-9')).status, 409);
    assert.equal((await check('ben-9', b)).status, 200);
    assert.match((await check('ben-9', a)).body.error, /belongs to another/);
    // the refused one is of use as soon as someone else signs in to it
    people.dora = { psn: '1004', nintendo: '0a0b', xbox: '2533004', minutes: { Tunic: 60 } };
    await h.patch(`/accounts/${again}`, { config: cfg(platform, 'dora-1') });
    assert.equal(await sync(again), null);
    assert.deepEqual(hours(again), { Tunic: 60 });
  });

  test(`${LABEL[platform]}: two new tokens of one person read at the same moment count once`, async (t) => {
    t.after(wipe);
    const ids = [await add(platform, 'anna-1'), await add(platform, 'anna-2')];
    const said = await Promise.all(ids.map(sync));
    assert.equal(said.filter((m) => m === null).length, 1, String(said));
    assert.equal(total(), 690);
    assert.equal((await Promise.all(ids.map(sync))).filter((m) => m === null).length, 1);
    assert.equal(total(), 690);
  });

  test(`${LABEL[platform]}: linked twice before this was checked, one goes on and the other stops`, async (t) => {
    t.after(wipe);
    const [a, b] = [await add(platform, 'anna-1'), await add(platform, 'ben-1')];
    await sync(a); await sync(b);
    h.db.prepare('UPDATE accounts SET state = (SELECT state FROM accounts WHERE id = ?), config = ? WHERE id = ?').run(a, JSON.stringify(cfg(platform, 'anna-2')), b);
    assert.equal(await sync(a), null);
    assert.match(await sync(b), /already connected as “anna-1”/);
    // paused, the older one no longer stands in the way
    await h.patch(`/accounts/${a}`, { enabled: false });
    assert.equal(await sync(b), null);
  });
}

for (const platform of ['psn', 'nintendo']) {
  test(`${LABEL[platform]}: renewed with someone else's sign-in, the hours here stay as they were`, async (t) => {
    t.after(wipe);
    const a = await add(platform, 'anna-1');
    assert.equal(await sync(a), null);
    await h.patch(`/accounts/${a}`, { config: cfg(platform, 'ben-1') });
    assert.match(await sync(a), new RegExp(`another player’s ${LABEL[platform]} account`));
    if (platform === 'psn') { // nor is anything else of theirs read
      const acc = h.inst.app.sync.account(a);
      const { psn: provider } = await import('../src/providers/psn.js');
      await assert.rejects(provider.presence(acc, h.inst.app.sync.ctxFor(acc)), /another player’s/);
    }
    assert.deepEqual(hours(a), { Celeste: 90, Hades: 600 });
    people.anna.minutes.Hades = 660;
    t.after(() => { people.anna.minutes.Hades = 600; });
    await h.patch(`/accounts/${a}`, { config: cfg(platform, 'anna-2') });
    assert.equal(await sync(a), null);
    assert.deepEqual(hours(a), { Celeste: 90, Hades: 660 });
  });
}

test('an Xbox list that names nobody: a second account asks who it is, and waits when that fails', async (t) => {
  t.after(async () => { silent = false; down = null; await wipe(); });
  silent = true;
  const a = await add('xbox', 'anna-1'); assert.equal(await sync(a), null);
  const again = await add('xbox', 'anna-2');
  assert.equal(await sync(a), null); // (now one of several, it learns its own)
  down = '/presence';
  assert.notEqual(await sync(again), null);
  assert.equal(total(), 690);
  down = null;
  assert.match(await sync(again), /already connected as “anna-1”/);
  assert.equal(total(), 690);
});

test('Nintendo tokens that name nobody: the profile says who it is', async (t) => {
  t.after(async () => { silent = false; await wipe(); });
  silent = true;
  const a = await add('nintendo', 'anna-1'); assert.equal(await sync(a), null);
  assert.match(await sync(await add('nintendo', 'anna-2')), /already connected as/);
  await h.patch(`/accounts/${a}`, { config: cfg('nintendo', 'ben-1') });
  assert.match(await sync(a), /another player’s Nintendo/);
  assert.equal(total(), 690);
});

test('a second account nobody named is called after its player; the first and given names stay', async (t) => {
  t.after(async () => { down = null; await wipe(); });
  const names = () => h.db.prepare('SELECT name FROM accounts ORDER BY id').all().map((r) => r.name);
  const make = async (platform, token, name) => { const { id } = await h.post('/accounts', { platform, name, config: cfg(platform, token), sync: false }); assert.equal(await sync(id), null); return id; };
  await make('psn', 'anna-1');
  down = '/profiles'; // (the name is nice to have: without it the account still reads)
  const ben = await make('psn', 'ben-1');
  assert.deepEqual(names(), ['PlayStation', 'PlayStation (2)']);
  down = null;
  assert.equal(await sync(ben), null);
  await make('psn', 'cleo-1', 'Cleo');
  await make('xbox', 'anna-1'); await make('xbox', 'ben-1');
  assert.deepEqual(names(), ['PlayStation', 'PlayStation (ben_ps)', 'Cleo', 'Xbox', 'Xbox (ben XL)']);
});

test('two servers number their users alike: user 1 on each is a person of their own', async () => {
  const { samePlayer } = await import('../src/services/accountmerge.js');
  const put = (url, user) => Number(h.db.prepare("INSERT INTO accounts(platform, name, config, state, created_at) VALUES ('romm', ?, ?, ?, 1)").run(url, JSON.stringify({ url, token: url }), JSON.stringify({ romm_user: user })).lastInsertRowid);
  const one = put('http://one.test', '1:5'); put('http://two.test', '1:5');
  const like = (url, user) => samePlayer(h.db, { platform: 'romm', config: { url }, state: { romm_user: user } }).map((a) => a.id);
  assert.deepEqual(like('one.test/', '1:'), [one]);
  assert.deepEqual(like('http://one.test', '2:5'), []);
  assert.deepEqual(like('http://three.test', '1:5'), []);
  await wipe();
});
