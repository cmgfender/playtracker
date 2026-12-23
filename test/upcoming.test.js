// Upcoming releases: your Steam wishlist and the games marked Wishlist here, and their calendar link.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/server.js';
import { steam } from '../src/providers/steam.js';
import { igdbDate, span, steamDate, upcomingReleases } from '../src/services/upcoming.js';
import { dataVersion } from '../src/services/stats.js';
import { Settings } from '../src/services/settings.js';
import { libraryReplaced } from '../src/db.js';

const log = { info() {}, warn() {}, error() {}, debug() {} };
const DAY = 86_400_000;
const at = (s) => Date.parse(s) / 1000;
const NOW = Date.parse('2027-01-10T18:00:00Z');
const soon = (date, how, more = {}) => ({ steam_release_date: at(date), is_coming_soon: true, coming_soon_display: how, ...more });

test('a date is kept only as exactly as the store tells it', () => {
  assert.equal(steamDate(soon('2027-03-05T18:00:00Z', 'date_full')), '2027-03-05');
  assert.equal(steamDate(soon('2027-04-01T06:59:00Z', 'date_month')), '2027-03', 'Pacific time: still March there');
  assert.equal(steamDate(soon('2027-06-30T18:00:00Z', 'date_quarter')), '2027-Q2');
  assert.equal(steamDate(soon('2027-12-31T18:00:00Z', 'date_year')), '2027');
  for (const how of ['text_comingsoon', 'text_tba', undefined, 'something_new']) assert.equal(steamDate(soon('2027-12-31T18:00:00Z', how)), null);
  assert.equal(steamDate({}), null);
  for (const t of [1e15, -1, 'soon']) assert.equal(steamDate({ ...soon('2027-03-05', 'date_full'), steam_release_date: t }), null, 'no time a date can hold');
  assert.equal(steamDate({ steam_release_date: at('2027-01-04T18:00:00Z') }), '2027-01-04', 'out');

  const d = (date, format) => ({ date: at(date), ...(format ? { date_format: { format } } : {}) });
  const g = (...release_dates) => igdbDate({ first_release_date: release_dates[0]?.date, release_dates }, NOW);
  assert.equal(g(d('2027-03-05', 'YYYYMMMMDD')), '2027-03-05');
  assert.equal(g(d('2027-03-31', 'YYYYMMMM')), '2027-03');
  assert.equal(g(d('2027-09-30', 'YYYYQ3')), '2027-Q3');
  assert.equal(g(d('2027-12-31', 'YYYY')), '2027');
  assert.equal(g(d('2027-12-31', 'TBD')), null);
  assert.equal(g(d('2027-12-31')), null, 'a bare timestamp may be a placeholder');
  assert.equal(g(d('2027-05-01', 'YYYYMMMMDD'), d('2027-03-05', 'YYYYMMMMDD')), '2027-03-05', 'the first console it comes to');
  assert.equal(igdbDate({ release_dates: [d('2020-05-01', 'YYYYMMMMDD'), d('2027-03-05', 'YYYYMMMMDD')] }, NOW), '2027-03-05', 'not the console it came to long ago');
  assert.equal(igdbDate({ first_release_date: at('2020-01-01'), release_dates: [d('2027-05-01', 'YYYYMMMMDD')] }, NOW), null, 'out for years: a new version is no release to wait for');
  assert.equal(igdbDate(undefined, NOW), null);
  assert.equal(g({ date: 1e15, date_format: { format: 'YYYYMMMMDD' } }), null);
  assert.deepEqual(['2027-02', '2027-Q4', '2028', '2027-02-03'].map((x) => Object.values(span(x)).join(' ')), ['2027-02-01 2027-02-28', '2027-10-01 2027-12-31', '2028-01-01 2028-12-31', '2027-02-03 2027-02-03']);
});

/** Steam with this wishlist: { appid: [name, release] }. */
const store = (list, { broken = 0 } = {}) => {
  const calls = [];
  const http = async (url) => {
    calls.push(url);
    if (url.includes('/IWishlistService/')) return { response: list ? { items: Object.keys(list).map((appid) => ({ appid: Number(appid), priority: 0, date_added: 1 })) } : {} };
    if (broken && calls.length > broken) return { response: {} };
    const { ids } = JSON.parse(new URL(url).searchParams.get('input_json'));
    return { response: { store_items: ids.map(({ appid }) => ({ appid, name: list[appid][0], release: list[appid][1] })) } };
  };
  return { calls, http };
};
const account = { config: { api_key: 'K' }, state: { steamid64: '765' } };

test('the Steam wishlist: only what is still to come or just out, a hundred at a time', async () => {
  const list = Object.fromEntries(Array.from({ length: 230 }, (_, i) => [i + 1, [`Old ${i + 1}`, { steam_release_date: at('2020-01-01') }]]));
  list[7] = ['Soon', soon('2027-03-05T18:00:00Z', 'date_full')];
  list[150] = ['Just out', { steam_release_date: at('2027-01-04T18:00:00Z') }];
  list[230] = ['Some day', soon('2028-01-01', 'text_tba')];
  const s = store(list);
  assert.deepEqual(await steam.wishlist(account, { http: s.http }, { now: NOW }), { total: 230, games: [
    { id: 7, title: 'Soon', on: '2027-03-05' }, { id: 150, title: 'Just out', on: '2027-01-04' }, { id: 230, title: 'Some day', on: null }] });
  assert.equal(s.calls.length, 4);
  assert.deepEqual(await steam.wishlist(account, { http: store(null).http }), { total: 0, games: [] }, 'empty, or private');
  await assert.rejects(steam.wishlist(account, { http: store(list, { broken: 2 }).http }), /no details/, 'half a wishlist is none');
  assert.equal(await steam.wishlist(account, { http: store(list).http, stopped: () => true }, { now: NOW }), null, 'stopped half way: nothing');
  const other = async (url) => (url.includes('/IWishlistService/') ? store({ 7: 1 }).http(url) : { response: { store_items: [{ appid: 8, name: 'Not asked for', release: soon('2027-03-05', 'date_full') }, { appid: 7 }] } });
  assert.deepEqual((await steam.wishlist(account, { http: other }, { now: NOW })).games, []);
});

async function start(t) {
  const app = createApp({ dbFile: ':memory:', password: '', log, scheduler: false });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  t.after(() => app.close());
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  const { db } = app.app;
  const call = async (path, body) => (await fetch(origin + path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {})).json();
  const wish = (title, { igdb = null, status = 'wishlist', hidden = 0, release = null } = {}) => {
    const id = Number(db.prepare('INSERT INTO games(title, norm_title, status, hidden, created_at, updated_at) VALUES (?, ?, ?, ?, 1, 1)').run(title, title.toLowerCase(), status, hidden).lastInsertRowid);
    if (igdb) db.prepare("INSERT INTO game_meta(game_id, igdb_id, matched_by, release_date, fetched_at) VALUES (?, ?, 'title', ?, 1)").run(id, igdb, release);
    return id;
  };
  const steamHas = (games, more = {}) => {
    db.prepare("DELETE FROM accounts WHERE platform = 'steam'").run();
    db.prepare("INSERT INTO accounts(id, platform, name, created_at, config, state) VALUES (9, 'steam', 'Me', 1, ?, ?)").run(JSON.stringify(account.config), JSON.stringify({ steamid64: '765', wishlist: { steamid: '765', at: NOW, total: games.length, games }, ...more }));
  };
  const dates = (d) => db.prepare("INSERT INTO settings(key, value) VALUES ('wish_dates', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify({ at: NOW, dates: d }));
  return { app, db, origin, call, wish, steamHas, dates };
}
const events = (ics) => ics.replace(/\r\n /g, '').split('BEGIN:VEVENT').slice(1).map((e) => Object.fromEntries(e.split('END:VEVENT')[0].trim().split('\r\n').map((l) => [l.slice(0, l.indexOf(':')), l.slice(l.indexOf(':') + 1)])));

test('both wishlists make one list, with the closer date; hidden and long released games stay out', async (t) => {
  const s = await start(t);
  s.steamHas([{ id: 1, title: 'Alpha', on: '2027-03' }, { id: 2, title: 'Beta', on: '2027-02-02' }, { id: 3, title: 'Hidden One', on: '2027-02-02' }, { id: 4, title: 'Some Year', on: '2027' }, { id: 5, title: 'Last Month', on: '2026-12' }, { id: 6, title: 'Out Now', on: '2027-01-04' }]);
  const a = s.wish('Alpha', { igdb: 11 }); s.wish('Gamma', { igdb: 12 }); s.wish('No Match');
  s.wish('Classic', { igdb: 13, release: Date.parse('1998-01-01') }); s.wish('Hidden One', { status: 'unset', hidden: 1 }); s.wish('Playing', { igdb: 14, status: 'playing' });
  s.dates({ 11: '2027-03-20', 12: '2027-Q2', 13: null, 14: '2027-05-05' });
  const u = upcomingReleases(s.db, NOW);
  assert.deepEqual(u.releases.map((r) => [r.title, r.on, r.precision, r.wishlists.join('+'), r.out]), [
    ['Out Now', '2027-01-04', 'day', 'steam', true], ['Beta', '2027-02-02', 'day', 'steam', false],
    ['Alpha', '2027-03-20', 'day', 'steam+vestigo', false], ['Gamma', '2027-Q2', 'quarter', 'vestigo', false]]);
  assert.equal(u.releases[2].game_id, a);
  assert.equal(u.undated, 2, 'a year alone, and one without a date');
  assert.deepEqual(u.steam, { checked_at: NOW, games: 6 });
  s.steamHas([{ id: 1, title: 'Alpha', on: '2027-03' }], { steamid64: '999' });
  assert.equal(upcomingReleases(s.db, NOW).steam, null, 'another profile’s wishlist is not yours');
  s.steamHas([{ id: 7, title: 'Today', on: '2027-01-10' }]);
  assert.equal(upcomingReleases(s.db, NOW).releases.find((r) => r.title === 'Today').out, true, 'out on its day');
  s.db.prepare('UPDATE accounts SET enabled = 0').run();
  assert.equal(upcomingReleases(s.db, NOW).steam, null, 'an account that is off');
});

test('one game wished for under two names, or on two Steam accounts, is one release', async (t) => {
  const s = await start(t);
  s.wish('Quest: Deluxe', { igdb: 11 }); const a = s.wish('Quest', { igdb: 11 }); s.wish('Quest II', { igdb: 12 });
  s.dates({ 11: '2027-03-20', 12: '2027-04-20' });
  assert.deepEqual(upcomingReleases(s.db, NOW).releases.map((r) => [r.title, r.on]), [['Quest: Deluxe', '2027-03-20'], ['Quest II', '2027-04-20']]);
  // Steam's name for it joins both
  s.steamHas([{ id: 1, title: 'Quest', on: '2027-03' }]);
  s.db.prepare("INSERT INTO accounts(id, platform, name, created_at, config, state) SELECT 10, platform, 'Other', 1, config, state FROM accounts WHERE id = 9").run();
  const { releases, steam: st } = upcomingReleases(s.db, NOW);
  assert.deepEqual(releases.map((r) => [r.title, r.on, r.steam_appid, r.igdb_id, r.url, r.wishlists.join('+')]), [
    ['Quest', '2027-03-20', 1, 11, 'https://store.steampowered.com/app/1', 'steam+vestigo'], ['Quest II', '2027-04-20', null, 12, null, 'vestigo']]);
  assert.ok(releases[0].game_id && releases[0].game_id <= a && !('keys' in releases[0]));
  assert.equal(st.games, 2);
  const link = await s.call('/api/v1/tokens', { scope: 'calendar-releases' });
  const ids = events(await (await fetch(s.origin + link.path)).text()).map((e) => e.UID);
  assert.equal(new Set(ids).size, ids.length);
});

test('its own calendar link: a day each, moved with the date, and none of your play', async (t) => {
  const s = await start(t);
  const now = Date.now(); const day = (n) => new Date(now + n * DAY).toISOString().slice(0, 10);
  const g = await s.call('/api/v1/games', { title: 'Played Game' });
  await s.call('/api/v1/sessions', { game_id: g.id ?? g.game?.id, started_at: now - DAY, minutes: 60 });
  const link = await s.call('/api/v1/tokens', { scope: 'calendar-releases' });
  assert.equal((await s.call('/api/v1/tokens')).find((x) => x.id === link.id).name, 'Upcoming releases link');
  const feed = async (l = link) => (await fetch(s.origin + l.path)).text();
  assert.deepEqual(events(await feed()), [], 'nothing on it yet is still a calendar');
  s.steamHas([{ id: 1, title: 'Alpha, the Game', on: day(20) }, { id: 2, title: 'Beta', on: `${new Date(now).getFullYear() + 1}-Q3` }]);
  const [a, b] = events(await feed());
  assert.deepEqual([a.UID, a['DTSTART;VALUE=DATE'], a['DTEND;VALUE=DATE'], a.SUMMARY, a.URL], ['release-steam-1@vestigo', day(20).replaceAll('-', ''), day(21).replaceAll('-', ''), 'Alpha\\, the Game comes out', 'https://store.steampowered.com/app/1']);
  assert.match(b.SUMMARY, /^Beta \(some time in Q3 \d{4}\)$/);
  assert.match(b['DTSTART;VALUE=DATE'], /0701$/);
  assert.match(b.DESCRIPTION, /The day is not known yet/);
  assert.ok(!(await feed()).includes('Played Game'));
  const plays = await s.call('/api/v1/tokens', { scope: 'calendar' });
  assert.deepEqual(events(await feed(plays)).map((e) => e.SUMMARY), ['Played Game'], 'and the link for sessions shows no releases');
  s.steamHas([{ id: 1, title: 'Alpha, the Game', on: day(50) }]);
  s.wish('Odd Link', { igdb: 50 }); s.dates({ 50: day(60) }); s.db.prepare("UPDATE game_meta SET url = 'javascript:alert(1)'").run();
  assert.equal(events(await feed())[1].URL, undefined, 'only web addresses');
  s.db.prepare("DELETE FROM games WHERE title = 'Odd Link'").run();
  const moved = events(await feed());
  assert.deepEqual([moved.length, moved[0].UID, moved[0]['DTSTART;VALUE=DATE']], [1, a.UID, day(50).replaceAll('-', '')]);
});

test('read after a sync twice a day at most; a failed read keeps the last one', async (t) => {
  const s = await start(t); const { sync } = s.app.app;
  s.steamHas([]); s.db.prepare("UPDATE accounts SET state = '{\"steamid64\":\"765\"}'").run();
  let list = { 1: ['Alpha', soon('2027-03-05T18:00:00Z', 'date_full')] }; let fail = false; let calls = 0;
  sync.ctxFor = () => ({ http: async (url) => { calls++; if (fail) throw new Error('down'); return store(list).http(url); } });
  const version = dataVersion(s.db);
  await sync.readWishlist(9, { now: NOW });
  assert.equal(dataVersion(s.db), version, 'answers kept in memory stay');
  assert.equal(calls, 2);
  await sync.readWishlist(9, { now: NOW + 3_600_000 });
  assert.equal(calls, 2);
  fail = true; await assert.rejects(sync.readWishlist(9, { now: NOW + DAY }));
  assert.equal(upcomingReleases(s.db, NOW).releases.length, 1);
  fail = false; list = {}; const before = calls;
  await sync.readWishlist(9, { now: NOW + DAY + 60_000 });
  assert.equal(calls, before, 'refused: not asked again with every sync');
  await sync.readWishlist(9, { now: NOW + DAY + 3_600_000 });
  assert.deepEqual(upcomingReleases(s.db, NOW).releases, [], 'taken off the wishlist, or bought');
  // a clock set back, or another profile: read again at once
  let n = calls; await sync.readWishlist(9, { now: NOW }); assert.equal(calls, n + 1);
  s.db.prepare("UPDATE accounts SET state = json_set(state, '$.steamid64', '999')").run();
  n = calls; await sync.readWishlist(9, { now: NOW }); assert.equal(calls, n + 1);
  // removed while Steam was answering
  sync.ctxFor = () => ({ http: async () => { await fetch(`${s.origin}/api/v1/accounts/9`, { method: 'DELETE' }); return { response: {} }; } });
  assert.equal(await sync.readWishlist(9, { now: NOW + 2 * DAY }), null);
});

test('IGDB dates for games marked Wishlist here: only those, again twice a day and for a new one', async (t) => {
  const s = await start(t); const { igdb } = s.app.app;
  s.wish('Alpha', { igdb: 11 }); s.wish('Old', { igdb: 12, release: Date.parse('1999-01-01') }); s.wish('Mine', { igdb: 13, status: 'playing' });
  igdb.configured = () => true; const asked = [];
  igdb.query = async (_e, body) => { asked.push(/id = \(([^)]*)\)/.exec(body)[1]); return [{ id: 11, first_release_date: at('2027-03-05'), release_dates: [{ date: at('2027-03-05'), date_format: { format: 'YYYYMMMMDD' } }] }]; };
  await igdb.readWishDates({ now: NOW }); await igdb.readWishDates({ now: NOW + 60_000 });
  assert.deepEqual(asked, ['11']);
  assert.equal(upcomingReleases(s.db, NOW).releases[0].on, '2027-03-05');
  s.wish('Beta', { igdb: 14 }); await igdb.readWishDates({ now: NOW + 120_000 });
  await igdb.readWishDates({ now: NOW + DAY });
  assert.deepEqual(asked, ['11', '11,14', '11,14']);
  assert.ok(!('wish_dates' in new Settings(s.db).public()), 'kept with the settings, not one of them');
  await igdb.readWishDates({ now: NOW });
  assert.equal(asked.length, 4, 'a clock set back: read again');
  // the library was replaced (a backup restored) while IGDB was answering: its dates belong to the old one
  igdb.query = async () => { libraryReplaced(s.db); return []; };
  assert.equal(await igdb.readWishDates({ now: NOW + 3 * DAY }), null);
  assert.equal(upcomingReleases(s.db, NOW).releases[0].on, '2027-03-05');
});
