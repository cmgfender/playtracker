// Call of Duty: the report Activision sends when you ask for your own data. The page is written here the way
// real ones are: a heading for each game, a smaller one for each list, and the newest match first.
import { describe, test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/server.js';
import { tx } from '../src/db.js';
import { applyItems, parseAccount } from '../src/services/sync.js';
import { callOfDuty } from '../src/services/callofduty.js';
import { matchTimes, zipImporter } from '../public/chosenfile.js';

const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const HEAD = ['UTC Timestamp', 'Account Type', 'Device Type', 'Game Type', 'Match ID', 'Match Start Timestamp', 'Match End Timestamp', 'Map', 'Skill', 'IP Address'];
const table = (head, rows) => `<table border="1">\n<tr>${head.map((h) => `<th>${h}</th>`).join('')}</tr>\n${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('\n')}</table>`;
const match = (start, end, { device = 'ps5', account = 'PlayStation Network' } = {}) => [start, account, device, 'Domination', '13691519802436179424', start, end, 'Nuketown &amp; more', '11', '203.0.113.7'];
const list = (game, rows, name = 'Multiplayer Match Data (reverse chronological)') => `<h1>${game}</h1><h2>marketplace balances</h2>${table(['Currency', 'Balance'], [['COD Points', '100']])}<h2>${name}</h2>${table(HEAD, rows)}`;
const page = (...games) => `<!DOCTYPE html><html><head><title>Activision SAR Report</title></head><body><h1>Activision SAR Report</h1><h1>Activision Account</h1><h2>General</h2>${table(['Key', 'Value'], [['email', 'someone@example.com']])}${games.join('')}</body></html>`;
const BO6 = list('Call of Duty: Black Ops 6', [match('2024-12-07 09:00:00', '2024-12-07 09:30:00'), match('2024-12-06 22:13:00', '2024-12-06 22:23:00'), match('2024-12-06 22:13:00', '2024-12-06 22:23:00'), match('2024-12-06 22:00:00', '2024-12-06 22:08:00')]);
const WARZONE = list('Call of Duty: Warzone 2.0', [match('2023-01-05 20:00:00', '2023-01-05 20:25:00')], 'Battle Royale Match Data');
const read = (text, now) => callOfDuty([{ name: 'a.html', text }], now);
const short = (rows) => rows.map((r) => [r.title, r.platform, r.playtime_minutes, r.sessions.map((s) => `${s.started_at.slice(0, 16)} ${s.minutes}`)]);

describe('Activision’s report', () => {
  test('every match list of every game; matches close together are one sitting; one listed twice counts once', () => {
    assert.deepEqual(short(read(page(BO6, WARZONE)).rows), [
      ['Call of Duty: Black Ops 6', 'psn', 53, ['2024-12-06T22:00 23', '2024-12-07T09:00 30']],
      ['Call of Duty: Warzone', 'psn', 25, ['2023-01-05T20:00 25']],
    ]);
  });
  test('a letter that is longer in lower case moves nothing after it', () => {
    for (const n of [1, 3, 60]) {
      const cities = `<h1>Sign ins</h1><h2>Places</h2>${table(['City'], Array(n).fill(['İstanbul']))}`;
      assert.deepEqual(short(read(page(cities, BO6, WARZONE)).rows), short(read(page(BO6, WARZONE)).rows), `${n} of them`);
      assert.equal(matchTimes(page(cities, BO6, WARZONE)).replace('<h1>Sign ins</h1>', ''), matchTimes(page(BO6, WARZONE)), `${n} of them, in the browser`);
    }
  });
  test('each console and PC store is a copy of its own', () => {
    const rows = [['ps4', 'PlayStation Network'], ['xboxsx', 'Xbox Live'], ['pc', 'Battle.net'], ['pc', 'Steam'], ['pc', 'PlayStation Network'], ['', 'Xbox Live'], ['', '']]
      .map(([device, account], i) => match(`2024-01-0${i + 1} 10:00:00`, `2024-01-0${i + 1} 11:00:00`, { device, account }));
    assert.deepEqual(read(page(list('Call of Duty: Vanguard', rows))).rows.map((r) => r.platform), ['psn', 'xbox', 'battlenet', 'steam', 'pc', 'import']);
  });
  test('matches with no real start and end are left out and said', () => {
    const bad = [['', ''], ['NO DATA', 'NO DATA'], ['2024-01-01 10:00:00', '2024-01-01 09:00:00'], ['1970-01-01 00:00:00', '2024-01-01 09:00:00'], ['2024-01-01 10:00:00', '2024-01-03 10:00:00'], ['2999-01-01 10:00:00', '2999-01-01 10:10:00'], ['2024-13-45 99:00:00', 'x']];
    const out = read(page(list('Call of Duty: Vanguard', [...bad.map(([a, b]) => match(a, b)), match('2024-01-01 12:00:00', '2024-01-01 12:10:00')])));
    assert.equal(out.rows[0].playtime_minutes, 10);
    assert.match(out.notes.join(' '), /7 matches have no usable start and end/);
    assert.match(read(page(list('Call of Duty: Vanguard', [match('', '')]))).notes[0], /no matches with a start and an end/);
  });
  test('what the browser sends says the same, and nothing about you', () => {
    const whole = page(BO6, WARZONE); const sent = matchTimes(whole);
    assert.deepEqual(read(sent).rows, read(whole).rows);
    for (const secret of ['someone@example.com', '203.0.113.7', 'COD Points', '13691519802436179424', 'Nuketown']) assert.ok(!sent.includes(secret), secret);
    assert.equal(zipImporter([{ name: 'SAR/readme.txt', size: 5, method: 8 }, { name: 'SAR/123-ACTIVISION_ACCOUNT.html', size: 500, method: 8 }]).file.size, 500);
  });
  test('a damaged page never hangs or throws', () => {
    const whole = page(BO6, WARZONE); let seed = 7; const random = (n) => (seed = (seed * 48271) % 2147483647) % n;
    for (let i = 0; i < 1500; i++) {
      const a = random(whole.length); const text = i % 2 ? whole.slice(0, a) : whole.slice(0, a) + whole.slice(a + random(200));
      for (const r of [...read(text).rows, ...read(matchTimes(text)).rows]) assert.ok(r.playtime_minutes >= 0 && r.title);
    }
    const started = performance.now();
    read(page(list('X', Array.from({ length: 40_000 }, (_, i) => { const t = Date.UTC(2021, 0, 1) + i * 3_600_000; const s = (x) => new Date(x).toISOString().slice(0, 19).replace('T', ' '); return match(s(t), s(t + 600_000)); }))));
    read('<table>'.repeat(200_000)); read('<h1>'.repeat(200_000)); matchTimes('<h2>'.repeat(200_000));
    assert.ok(performance.now() - started < 15_000, `${Math.round(performance.now() - started)} ms`);
  });
});

describe('importing it', () => {
  let app; let db; let base;
  beforeEach(async () => { app = createApp({ dbFile: ':memory:', password: '', log: quiet, scheduler: false }); db = app.app.db; await new Promise((r) => { app.server.listen(0, '127.0.0.1', r); }); base = `http://127.0.0.1:${app.server.address().port}/api/v1`; });
  afterEach(() => app.close());
  const post = async (text) => { const r = await fetch(`${base}/import/apps`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ files: [{ name: 'x-ACTIVISION_ACCOUNT.html', text }] }) }); return { status: r.status, body: await r.json() }; };
  const games = () => db.prepare('SELECT g.title, e.platform, e.playtime_min FROM games g JOIN entries e ON e.game_id = g.id ORDER BY g.title, e.platform').all().map((x) => Object.values(x));
  const played = () => db.prepare("SELECT minutes FROM sessions WHERE kind = 'play' ORDER BY started_at").all().map((x) => x.minutes);
  const account = (platform, items) => {
    db.prepare("INSERT INTO accounts(platform, name, config, enabled, created_at) VALUES (?, 'Me', '{}', 1, 0)").run(platform);
    const acc = parseAccount(db.prepare('SELECT * FROM accounts ORDER BY id DESC').get());
    tx(db, () => applyItems(db, acc, items, { settings: app.app.settings.all(), now: Date.now(), initial: true }));
  };
  test('without an account the games come in with their sessions, and the same report again adds nothing', async () => {
    const r = await post(page(BO6, WARZONE));
    assert.deepEqual([r.status, r.body.source_app], [200, 'Call of Duty'], JSON.stringify(r.body));
    const kept = [['Call of Duty: Black Ops 6', 'psn', 53], ['Call of Duty: Warzone', 'psn', 25]];
    assert.deepEqual([games(), played()], [kept, [25, 23, 30]]);
    await post(page(BO6, WARZONE));
    assert.deepEqual([games(), played()], [kept, [25, 23, 30]]);
  });
  test('an account’s total stands: matches become its sessions', async () => {
    account('psn', [{ extId: 'PPSA1', title: 'Call of Duty®: Black Ops 6', playtimeMin: 600 }]);
    await post(page(BO6)); await post(page(BO6));
    assert.deepEqual([games(), played()], [[['Call of Duty: Black Ops 6', 'psn', 600]], [23, 30]]);
  });
  test('an account that counts the Call of Duty app holds the matches of every game in it', async () => {
    account('psn', [{ extId: 'PPSA2', title: 'Call of Duty®', playtimeMin: 6000 }, { extId: 'CUSA3', title: 'Call of Duty®: Vanguard', playtimeMin: 300 }]);
    const old = list('Call of Duty: Vanguard', [match('2021-12-01 10:00:00', '2021-12-01 10:40:00')]);
    const r = await post(page(BO6, WARZONE, old));
    assert.match(r.body.notes.join(' '), /Call of Duty: Black Ops 6, Call of Duty: Warzone are filed under Call of Duty/);
    assert.deepEqual(games().map((g) => g[2]).sort((a, b) => a - b), [300, 6000], 'nothing is counted a second time');
    assert.deepEqual(played(), [40, 25, 23, 30]);
  });
  test('on Steam the game of 2003 is not the app', async () => {
    account('steam', [{ extId: '2620', title: 'Call of Duty', playtimeMin: 90 }]);
    await post(page(list('Call of Duty: Black Ops 6', [match('2024-12-07 09:00:00', '2024-12-07 09:30:00', { device: 'pc', account: 'Steam' })])));
    assert.deepEqual(games(), [['Call of Duty', 'steam', 90], ['Call of Duty: Black Ops 6', 'steam', 30]]);
  });
  test('another web page is refused plainly', async () => {
    const r = await post('<html><h1>Hello</h1><table><tr><td>1</td></tr></table></html>');
    assert.equal(r.status, 400); assert.match(r.body.error?.message || JSON.stringify(r.body), /No play time/);
  });
});
