// Overwatch from the page Blizzard sends when you ask for your own data. The page is written here the way a
// real one is: every table under its name, the game's own text for each stat, and the same tables twice, first
// with ids for the maps and then with their names.
import { describe, test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/server.js';
import { tx } from '../src/db.js';
import { applyItems, parseAccount } from '../src/services/sync.js';
import { isOverwatch, overwatchStats } from '../src/services/overwatch.js';
import { heroTimes, ofPage } from '../public/chosenfile.js';

const table = (head, rows) => `<table class="t"><thead><tr>${head.map((x) => `<th>${x}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((x) => `<td>${x}</td>`).join('')}</tr>`).join('\n')}</tbody></table>`;
const HERO = ['Hero', 'Stat Context Type', 'Stat Context Name', 'Stat', 'Amount'];
const MAP = ['Stat Context Type', 'Stat Context Name', 'Map', 'Stat', 'Amount'];
const [ELIMS, BLOWS, DEATHS] = ['Rpl {0}:Elimination:Eliminations;', 'Final Rpl {0}:Blow:Blows;', 'Rpl {0}:Death:Deaths;'];
const heroes = [
  ['Lúcio', 'UNRANKED', '', 'Time Played', '36000.5'], ['Lúcio', 'RANKED', 'Season 30', 'Time Played', '7200'], ['Lúcio', 'RULESET', 'OW2 Ranked - Season 10', 'Time Played', '3600'],
  ['Lúcio', 'UNRANKED', '', ELIMS, '1788.0'], ['Lúcio', 'UNRANKED', '', ELIMS, '6.0'], ['Lúcio', 'UNRANKED', '', `${ELIMS} - Most in Game`, '46'], ['Lúcio', 'UNRANKED', '', 'Healing Done', '16331.03'],
  ['Soldier: 76', 'UNRANKED', '', 'Time Played', '1.8E4'], ['Soldier: 76', 'UNRANKED', '', BLOWS, '200'], ['Soldier: 76', 'UNRANKED', '', DEATHS, '90'], ['Soldier: 76', 'UNRANKED', '', 'Hero Damage Done', '1234567.8'],
  ['0x02E0000000000400', 'RULESET', 'Mystery Heroes', 'Time Played', '1800'],
];
const maps = (named) => [['UNRANKED', '', named ? 'King’s Row' : '0x080000000000005B', 'Map Rpl {0}:Enter:Enters;', '361.0'], ['UNRANKED', '', named ? 'King’s Row' : '0x080000000000005B', 'Map Rpl {0}:Win:Wins;', '194'], ['UNRANKED', '', 'x', 'Offense Rpl {0}:Win:Wins;', '118']];
const half = (named) => `<h2>Player Map Stat</h2>${table(MAP, maps(named))}<h2>Player All Hero Stat</h2>${table(['Stat', 'Amount'], [['Time Played', '99999999']])}<h2>Hero Stat</h2>\n${table(HERO, heroes)}`;
const SECRETS = ['1 Secret Street', 'hello from chat', '203.0.113.7'];
const PAGE = `<!DOCTYPE html><html><body><h1>Blizzard</h1><h2>Home Address</h2>${table(['Key', 'Value'], [['Street', SECRETS[0]]])}<h2>Overwatch Chat</h2>${table(['Time', 'Text'], [['2024-01-01', SECRETS[1]]])}<h3>Activity History</h3>${table(['IP'], [[SECRETS[2]]])}${half(false)}${half(true)}</body></html>`;
const by = (stats) => Object.fromEntries(stats.map((s) => [s.label, s.value]));
const read = (text) => overwatchStats([{ name: 'a.html', text }]);
const WANT = { 'Most played hero': 'Lúcio', 'Matches won': 194, 'Matches won, share': 53.7, Eliminations: 1788, 'Final blows': 200, 'Time in ranked matches': 180, 'Matches played': 361, 'Time in matches': 1110,
  'Damage to heroes': 1234568, 'Healing done': 16331, Deaths: 90, 'Heroes played': 2, 'Time as Lúcio': 780, 'Time as Soldier: 76': 300 };

describe('Blizzard’s page', () => {
  test('the numbers: each table once though the page has it twice, a stat listed twice at its larger value', () => {
    const r = read(PAGE);
    assert.equal(r.minutes, 1110); assert.deepEqual(by(r.stats), WANT);
  });
  test('the browser sends only what is counted, and that gives the same numbers', () => {
    const sent = ofPage(PAGE);
    assert.deepEqual(read(sent), read(PAGE));
    for (const x of [...SECRETS, '99999999', 'Most in Game', 'Offense']) assert.ok(!sent.includes(x), x);
    assert.equal(heroTimes('<h1>Activision SAR Report</h1><table><tr><td>x</td></tr></table>'), '');
  });
  test('Overwatch by either name, and no other game', () => {
    for (const t of ['Overwatch', 'Overwatch 2', 'Overwatch® 2', 'Overwatch: Origins Edition', 'OVERWATCH 2']) assert.ok(isOverwatch(t), t);
    for (const t of ['Overwatch 3', 'Overwatched', 'Overwatch League', '', null]) assert.ok(!isOverwatch(t), String(t));
  });
  test('damaged pages: never an error, never a negative or an impossible number', () => {
    let seed = 7; const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
    const bits = ['<table>', '</table>', '<td>', '</tr>', '<h2>', '-5', '1e999', 'NaN', '{0}', '&#99999999;', '<', '\u0000', 'Time Played', '99999999999999999999'];
    for (let i = 0; i < 1500; i++) {
      let t = PAGE;
      for (let k = 0; k <= rnd(4); k++) { const at = rnd(t.length); t = t.slice(0, at) + bits[rnd(bits.length)] + t.slice(at + rnd(60)); }
      if (rnd(3) === 0) t = t.slice(0, rnd(t.length));
      for (const text of [t, ofPage(t)]) {
        const r = read(text);
        assert.ok(Number.isSafeInteger(r.minutes) && r.minutes >= 0);
        for (const s of r.stats) assert.ok(s.format === 'text' ? s.value : Number.isFinite(s.value) && s.value > 0 && s.value < 1e15, JSON.stringify(s));
      }
    }
  });
});

test('a letter that is longer in lower case moves nothing after it', () => {
  for (const n of [1, 3, 60]) {
    const page = PAGE.replace('<h2>Overwatch Chat</h2>', `<h2>Places</h2>${table(['City'], Array(n).fill(['İstanbul']))}<h2>Overwatch Chat</h2>`);
    assert.notEqual(page, PAGE);
    assert.equal(ofPage(page), ofPage(PAGE), `${n} of them, in the browser`);
    assert.deepEqual(read(page), read(PAGE), `${n} of them`);
  }
});

describe('imported', () => {
  let app; let db; let base;
  beforeEach(async () => {
    app = createApp({ dbFile: ':memory:', password: '', log: { info() {}, warn() {}, error() {}, debug() {} }, scheduler: false }); db = app.app.db;
    await new Promise((r) => { app.server.listen(0, '127.0.0.1', r); });
    base = `http://127.0.0.1:${app.server.address().port}/api/v1`;
  });
  afterEach(() => app.close());
  const call = async (method, path, body) => { const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) }); return { status: r.status, body: await r.json() }; };
  const send = async (dry, text = ofPage(PAGE)) => { const r = await call('POST', `/import/apps${dry ? '?dry_run=true' : ''}`, { files: [{ name: 'data.html', text }] }); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body; };
  const stats = async (id) => (await call('GET', `/game-stats?games=${id}`)).body.games.flatMap((g) => g.copies);
  const play = (title, platform = 'xbox') => {
    const id = Number(db.prepare("INSERT INTO accounts(platform, name, config, state, enabled, created_at) VALUES (?, ?, '{}', '{}', 1, 0)").run(platform, platform).lastInsertRowid);
    tx(db, () => applyItems(db, parseAccount(db.prepare('SELECT * FROM accounts WHERE id = ?').get(id)), [{ extId: '7', title, playtimeMin: 600, lastPlayedAt: Date.now() - 86_400_000 }], { settings: app.app.settings.all(), now: Date.now(), initial: true }));
    return db.prepare('SELECT game_id FROM entries WHERE account_id = ?').get(id).game_id;
  };
  const totals = () => ({ ...db.prepare('SELECT COUNT(*) n, SUM(playtime_min) m FROM entries').get() });

  test('an account already counts it: the numbers show there, and no hour is added', async () => {
    const id = play('Overwatch® 2'); const before = totals();
    const p = await send(true);
    assert.deepEqual([p.source_app, p.games, p.merged_synced, p.entries_created], ['Overwatch', 1, 1, 0]); assert.match(p.notes.join(' '), /19h in matches.*not added/);
    assert.deepEqual(await stats(id), [], 'a preview keeps nothing');
    await send(false);
    assert.deepEqual(totals(), before);
    const [copy, ...more] = await stats(id);
    assert.deepEqual([copy.platform, by(copy.stats), more.length], ['battlenet', WANT, 0]);
    assert.ok(!JSON.stringify((await call('GET', '/settings')).body).includes('Lúcio'));
    // a newer page takes the place of the last one
    await send(false, ofPage(PAGE.replaceAll('1788.0', '2000')));
    assert.equal(by((await stats(id))[0].stats).Eliminations, 2000);
  });
  test('nothing counts it: it comes in with its hours, once, however often the page is imported', async () => {
    const r = await send(false); assert.equal(r.entries_created, 1);
    const g = db.prepare('SELECT g.id, g.title, e.platform, e.playtime_min FROM games g JOIN entries e ON e.game_id = g.id').all();
    assert.deepEqual(g.map((x) => [x.title, x.platform, x.playtime_min]), [['Overwatch 2', 'battlenet', 1110]]);
    await send(false); assert.deepEqual(totals(), { n: 1, m: 1110 });
    assert.equal((await stats(g[0].id)).length, 1);
  });
  test('both names in the library: shown once on the series page', async () => {
    const a = play('Overwatch', 'xbox'); const b = play('Diablo IV', 'psn');
    db.prepare("INSERT INTO games(title, norm_title, created_at, updated_at) VALUES ('Overwatch 2', 'overwatch 2', 0, 0)").run();
    const c = db.prepare("SELECT id FROM games WHERE title = 'Overwatch 2'").get().id;
    await send(false);
    assert.deepEqual((await call('GET', `/game-stats?games=${c},${b},${a}`)).body.games.map((g) => g.game_id), [a]);
  });
  test('a page without Overwatch, or in another language, says so', async () => {
    const r = await send(true, `<h2>Hero Stat</h2>${table(['Held', 'Wert'], [['Lúcio', '5']])}`);
    assert.equal(r.games, 0); assert.match(r.notes[0], /English/);
    assert.equal((await call('POST', '/import/apps', { files: [{ name: 'x.html', text: '<h2>Else</h2>' }] })).status, 400);
  });
});
