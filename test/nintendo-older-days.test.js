// Nintendo's older days: the Parental Controls app's daily and monthly reports say which days history
// was played on. They move history to those days and never add to a total.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/server.js';
import { dailyRows, monthlyRows, pickPlayer, datedFrom } from '../src/providers/nintendo-parental.js';
import { nintendo } from '../src/providers/nintendo.js';
import { providerInfo } from '../src/providers/index.js';

const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const DAY = 86_400_000;
const ZELDA = '01007EF00011E000'; const KIRBY = '01004D300C5AE000';
const dayAt = (ago) => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - ago); return d; };
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const me = { playerId: 'p1', nickname: 'Link' }; const kid = { playerId: 'p2', nickname: 'Kid' };

const daily = (date, people, result = 'ACHIEVED') => ({ date, result, players: people.map(([profile, games]) => ({ profile, playedGames: games.map(([id, m]) => ({ meta: { applicationId: id.toLowerCase(), title: 'x' }, playingTime: m })) })) });
const monthly = (people) => ({ summary: { players: people.map(([profile, days]) => ({ profile, summary: { dailyStats: days.map(([date, id, m]) => ({ date, games: { [id]: { totalTime: m } } })) } })) } });

test('reports read as rows; a day still being counted, odd ids and impossible times stay out', () => {
  assert.deepEqual(dailyRows({ dailySummaries: [daily('2026-05-02', [[me, [[ZELDA, 30], ['nope', 5], [KIRBY, 0], [KIRBY, 5000]]]]), daily('2026-05-03', [[me, [[ZELDA, 9]]]], 'CALCULATING')] }),
    [{ player: 'p1', name: 'Link', day: '2026-05-02', title: ZELDA, minutes: 30 }]);
  assert.deepEqual(monthlyRows(monthly([[me, [['2026-04-01', ZELDA, 60], ['bad', ZELDA, 60]]]])), [{ player: 'p1', name: 'Link', day: '2026-04-01', title: ZELDA, minutes: 60 }]);
  for (const odd of [null, {}, { summary: null }, { dailySummaries: 'x' }, { summary: { players: [null, { summary: null }] } }]) assert.deepEqual([...dailyRows(odd), ...monthlyRows(odd)], []);
});

test('whose play it is: the name given, else the only player, else the account\'s nickname, else nobody', () => {
  const rows = [{ player: 'p1', name: 'Link' }, { player: 'p2', name: 'Kid' }];
  assert.equal(pickPlayer(rows, { name: ' kid ' }).rows[0].player, 'p2');
  assert.equal(pickPlayer(rows.slice(1), {}).rows.length, 1);
  assert.equal(pickPlayer(rows, { nickname: 'link' }).rows[0].player, 'p1');
  assert.deepEqual(pickPlayer(rows, { nickname: 'Other' }), { rows: [], names: ['Link', 'Kid'] });
  assert.equal(pickPlayer(rows.slice(1), { name: 'Link' }).rows.length, 0, 'the name given is not the one player there');
});

test('a day in both reports counts once; two consoles add up', () => {
  const r = (day, minutes) => ({ title: ZELDA, day, minutes });
  const [z] = datedFrom([[r('2026-05-02', 30), r('2026-05-02', 30), r('2026-05-01', 10)], [r('2026-05-02', 20)]]);
  assert.deepEqual([z.extId, z.from, z.days], [ZELDA, '2026-05-01', [{ day: '2026-05-01', minutes: 10 }, { day: '2026-05-02', minutes: 50 }]]);
});

test('the iPhone app does not offer the second sign-in; the server does', () => {
  const keys = (o) => providerInfo(null, o).find((p) => p.id === 'nintendo').fields.map((f) => f.key);
  assert.ok(keys().includes('parental_sign_in_link'));
  assert.deepEqual(keys({ onDevice: true }), ['sign_in_link', 'session_token']);
  assert.match(nintendo.checkConfig({ session_token: 'x', parental_sign_in_link: 'npf5c38e31cd085304b://auth#session_token_code=A' }).message, /not the Parental Controls sign-in link/);
});

/** Nintendo's services, a server with one account, and what the library says. */
async function world({ people, reports = {}, fail = {} }) {
  const { server, close, app } = createApp({ dbFile: ':memory:', password: '', scheduler: false, log: quiet });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;
  const calls = [];
  const realFetch = globalThis.fetch;
  const totals = { zelda: 3000, kirby: 45 };
  const reply = (url, opts) => {
    const u = new URL(url); const body = String(opts.body || '');
    if (u.pathname.endsWith('/api/session_token')) return { session_token: body.includes('54789befb391a838') ? 'PARENT' : 'STORE' };
    if (u.pathname.endsWith('/api/token')) return JSON.parse(body).session_token === 'PARENT' ? { access_token: 'PA', id_token: 'PI' } : { access_token: 'SA', id_token: 'SI' };
    if (u.pathname.endsWith('/play_histories')) {
      return { playHistories: [
        { titleId: ZELDA, titleName: 'Zelda', platform: 'HAC', firstPlayedAt: dayAt(900).toISOString(), lastPlayedAt: dayAt(20).toISOString(), totalPlayedDays: 80, totalPlayedMinutes: totals.zelda },
        { titleId: KIRBY, titleName: 'Kirby', platform: 'HAC', firstPlayedAt: dayAt(41).toISOString(), lastPlayedAt: dayAt(40).toISOString(), totalPlayedDays: 2, totalPlayedMinutes: totals.kirby }], recentPlayHistories: [], hiddenTitleList: [] };
    }
    if (u.pathname.endsWith('/users/me')) return { nickname: 'Link' };
    if (u.pathname.endsWith('fetchOwnedDevices')) return { ownedDevices: [{ deviceId: 'dev1', label: 'Switch' }] };
    if (u.pathname.endsWith('fetchDailySummaries')) return { dailySummaries: people };
    if (u.pathname.endsWith('fetchLatestMonthlySummary')) return { available: Object.keys(reports).map((m) => ({ year: Number(m.slice(0, 4)), month: Number(m.slice(5)) })), summary: {} };
    if (u.pathname.endsWith('fetchMonthlySummary')) return reports[`${u.searchParams.get('year')}-${u.searchParams.get('month')}`];
    return null;
  };
  globalThis.fetch = async (url, opts = {}) => {
    if (String(url).startsWith('http://127.0.0.1')) return realFetch(url, opts);
    calls.push({ url: String(url), headers: opts.headers });
    const bad = Object.entries(fail).find(([k]) => String(url).includes(k));
    const r = bad ? null : reply(String(url), opts);
    return new Response(JSON.stringify(r || {}), { status: r ? 200 : bad?.[1] || 404, headers: { 'content-type': 'application/json' } });
  };
  const call = async (p, method = 'GET', body = undefined) => (await fetch(base + p, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) })).json();
  const link = async (which = '') => {
    const { url } = await call(`/platforms/nintendo/sign-in${which && `?for=${which}`}`);
    const q = new URL(url).searchParams;
    return { q, link: `npf${q.get('client_id')}://auth#session_token_code=CODE&state=${q.get('state')}` };
  };
  const db = app.db;
  const rows = (id) => db.prepare("SELECT s.kind, s.minutes, s.window_start, s.window_end, s.started_at, s.confidence, s.id FROM sessions s JOIN entries e ON e.id = s.entry_id WHERE e.ext_id = ? ORDER BY s.window_start").all(id);
  const entry = (id) => db.prepare('SELECT * FROM entries WHERE ext_id = ?').get(id);
  return { app, db, call, link, calls, totals, rows, entry, fail, asked: (s) => calls.filter((c) => c.url.includes(s)).length, close: async () => { globalThis.fetch = realFetch; await close(); } };
}

const sum = (list) => list.reduce((a, x) => a + x.minutes, 0);

test('older days replace estimated dates and leave every total as it was; read once; edits here stay', async () => {
  const month = iso(dayAt(75)).slice(0, 7);
  const early = [`${month}-03`, `${month}-04`];
  const w = await world({
    people: [daily(iso(dayAt(20)), [[me, [[ZELDA, 90]]], [kid, [[ZELDA, 500]]]]), daily(iso(dayAt(25)), [[me, [[ZELDA, 60]]]])],
    reports: { [month]: monthly([[me, early.map((d) => [d, ZELDA, 120])], [kid, [[early[0], KIRBY, 600]]]]) },
  });
  try {
    const first = await w.link(); const second = await w.link('parental');
    assert.equal(second.q.get('client_id'), '54789befb391a838');
    assert.equal(second.q.get('scope'), 'openid user moonOwnedDevice:administration moonDailySummary moonMonthlySummary', 'nothing that changes a setting');
    const acc = await w.call('/accounts', 'POST', { platform: 'nintendo', config: { sign_in_link: first.link }, sync: false });
    await w.app.sync.sync(acc.id, 'initial');
    assert.equal(w.asked('znma'), 0, 'without the second sign-in the service is never asked');
    assert.equal(w.entry(ZELDA).baseline_min, 3000);

    // added later, on an account that has been syncing: the first sign-in stays signed in
    const patched = await w.call(`/accounts/${acc.id}`, 'PATCH', { config: { parental_sign_in_link: second.link } });
    assert.match(patched.config.parental_sign_in_link, /^••••••/);
    assert.doesNotMatch(JSON.stringify(await w.call('/accounts')), /PARENT|STORE/);
    await w.app.sync.sync(acc.id, 'manual');
    const after = (await w.call('/accounts')).find((a) => a.id === acc.id);
    assert.equal(after.last_status, 'ok', after.last_error);
    const z = w.entry(ZELDA);
    assert.equal(z.playtime_min, 3000, 'the total is Nintendo\'s');
    assert.equal(z.baseline_min, 3000 - 390);
    const plays = w.rows(ZELDA).filter((s) => s.kind === 'play');
    assert.deepEqual(plays.map((s) => [iso(new Date(s.window_start)), s.minutes]), [...early.map((d) => [d, 120]), [iso(dayAt(25)), 60], [iso(dayAt(20)), 90]]);
    assert.ok(plays.every((s) => s.started_at == null && s.confidence === 'window'), 'a day, never a made-up time');
    assert.equal(sum(w.rows(ZELDA)), 3000);
    const cut = new Date(`${early[0]}T00:00:00`).getTime();
    const guessed = w.rows(ZELDA).filter((s) => s.kind === 'estimate');
    assert.ok(guessed.length && guessed.every((s) => s.window_end <= cut + DAY), 'the rest is from before the first day Nintendo has');
    assert.equal(w.entry(KIRBY).baseline_min, 45, 'someone else\'s play is not yours');
    const days = w.db.prepare('SELECT COALESCE(SUM(minutes), 0) m FROM play_days WHERE entry_id = ? AND day = ? AND estimated = 0').get(z.id, iso(dayAt(20)));
    assert.equal(days.m, 90, 'the calendar shows it as real play');
    const [one] = w.calls.filter((c) => c.url.includes('znma'));
    assert.match(one.headers['User-Agent'], /^Vestigo/);

    // read once; a day deleted here is not written again, not even when the sign-in is renewed
    const asked = w.asked('znma');
    await w.app.sync.sync(acc.id, 'manual');
    assert.equal(w.asked('znma'), asked);
    await w.call(`/sessions/${plays[3].id}`, 'DELETE');
    const left = w.entry(ZELDA).playtime_min;
    await w.call(`/accounts/${acc.id}`, 'PATCH', { config: { parental_sign_in_link: (await w.link('parental')).link } });
    await w.app.sync.sync(acc.id, 'manual');
    assert.ok(w.asked('znma') > asked);
    assert.equal(w.rows(ZELDA).filter((s) => s.kind === 'play').length, 3);
    assert.equal(w.entry(ZELDA).playtime_min, left);
    assert.equal(sum(w.rows(ZELDA)), w.entry(ZELDA).playtime_min);
  } finally { await w.close(); }
});

test('several people and no name that fits: says so and guesses nobody; the name given later settles it', async () => {
  const w = await world({ people: [daily(iso(dayAt(20)), [[{ playerId: 'a', nickname: 'Zed' }, [[ZELDA, 30]]], [kid, [[ZELDA, 40]]]])] });
  try {
    const acc = await w.call('/accounts', 'POST', { platform: 'nintendo', config: { sign_in_link: (await w.link()).link, parental_sign_in_link: (await w.link('parental')).link }, sync: false });
    await w.app.sync.sync(acc.id, 'initial');
    let a = (await w.call('/accounts'))[0];
    assert.equal(a.last_status, 'warning');
    assert.match(a.last_error, /Zed, Kid.*Type your name on the console/);
    assert.equal(w.entry(ZELDA).baseline_min, 3000);
    const asked = w.asked('znma');
    await w.app.sync.sync(acc.id, 'manual');
    assert.equal(w.asked('znma'), asked, 'not asked again for the same answer');
    await w.call(`/accounts/${acc.id}`, 'PATCH', { config: { parental_player: 'zed' } });
    await w.app.sync.sync(acc.id, 'manual');
    a = (await w.call('/accounts'))[0];
    assert.equal(a.last_status, 'ok', a.last_error);
    assert.equal(w.entry(ZELDA).baseline_min, 2970);
  } finally { await w.close(); }
});

test('the older-days service failing leaves the sync as it was, and is asked again a day later', async () => {
  const w = await world({ people: [daily(iso(dayAt(20)), [[me, [[ZELDA, 30]]]])], fail: { znma: 403 } });
  try {
    const acc = await w.call('/accounts', 'POST', { platform: 'nintendo', config: { sign_in_link: (await w.link()).link, parental_sign_in_link: (await w.link('parental')).link }, sync: false });
    await w.app.sync.sync(acc.id, 'initial');
    assert.equal(w.entry(ZELDA).playtime_min, 3000);
    assert.match((await w.call('/accounts'))[0].last_error, /refused the Parental Controls sign-in/);
    delete w.fail.znma;
    const n = w.asked('znma');
    await w.app.sync.sync(acc.id, 'manual');
    assert.equal(w.asked('znma'), n);
    w.db.prepare("UPDATE accounts SET state = json_set(state, '$.parental.at', ?)").run(Date.now() - DAY - 1000);
    await w.app.sync.sync(acc.id, 'manual');
    assert.equal(w.entry(ZELDA).baseline_min, 2970);
    assert.equal((await w.call('/accounts'))[0].last_status, 'ok');
  } finally { await w.close(); }
});
