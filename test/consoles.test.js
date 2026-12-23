// Every console by its names: what a file, IGDB, RetroAchievements or a person calls it becomes one key;
// libraries saved before a name was known are put right once; a copy on one console matches that
// console's own game; and the search puts the originals first.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { openDb } from '../src/db.js';
import { MORE_CONSOLES } from '../src/data/consoles.js';
import { PLAYED_ON, playedOn, consoleKey } from '../src/services/playedon.js';
import { canonicalPlatform, repairPlatforms } from '../src/services/platforms.js';
import { systems, systemIds } from '../src/services/classics.js';
import { classics as shelfOf } from '../src/services/release-catalog.js';
import { consolesOfYear } from '../src/services/playoptions.js';
import { Igdb, fits, pickMatch, matchTitle, consoleInSearch, copyPlatforms, storeTitle } from '../src/services/igdb.js';
import { memorySearch, retroClues } from '../public/memories.js';
import { consoleQuery } from '../public/find.js';

const classics = Array.isArray(shelfOf) ? shelfOf : shelfOf();

describe('a console by any of its names', () => {
  test('typed, in a file and from IGDB it is one key', () => {
    const names = {
      nes: ['NES', 'Nintendo Entertainment System', 'Famicom', 'Nintendo Entertainment System (NES)', 'NES/Famicom', 'Nintendo NES'],
      snes: ['SNES', 'Super Nintendo', 'Super Nintendo Entertainment System', 'Super Famicom', 'SNES/Super Famicom', 'Super NES'],
      genesis: ['Genesis', 'Sega Genesis', 'Mega Drive', 'Sega Mega Drive/Genesis', 'Genesis/Mega Drive', 'Sega Mega Drive'],
      atari2600: ['Atari 2600', 'Atari VCS', 'Atari2600'],
      atari7800: ['Atari 7800'], lynx: ['Atari Lynx', 'Lynx'], jaguar: ['Atari Jaguar'],
      sms: ['Sega Master System', 'Master System'], gamegear: ['Game Gear', 'Sega Game Gear'], segacd: ['Sega CD', 'Mega-CD', 'Sega Mega-CD'], sega32x: ['Sega 32X', '32X'],
      tg16: ['TurboGrafx-16', 'PC Engine', 'TurboGrafx-16/PC Engine'], neogeo: ['Neo Geo', 'Neo Geo AES'], c64: ['Commodore 64', 'C64'], '3do': ['3DO', '3DO Interactive Multiplayer'],
    };
    for (const [key, list] of Object.entries(names)) for (const n of list) {
      assert.equal(playedOn(n).platform, key, `typed: ${n}`);
      assert.equal(canonicalPlatform(n), key, `in a file: ${n}`);
      assert.equal(consoleKey(n), key, n);
    }
  });
  test('the names emulators and their front ends use', () => {
    const names = { 'Nintendo - Super Nintendo Entertainment System': 'snes', 'Sega - Mega Drive - Genesis': 'genesis', 'NEC - PC Engine CD - TurboGrafx-CD': 'tg16', 'Coleco - ColecoVision': 'colecovision',
      'The 3DO Company - 3DO': '3do', 'Atari - 2600': 'atari2600', 'SNK - Neo Geo Pocket Color': 'ngp', snesna: 'snes', pcengine: 'tg16', MAME: 'arcade', 'FBNeo - Arcade Games': 'arcade', cdimono1: 'cdi' };
    for (const [n, k] of Object.entries(names)) assert.deepEqual([playedOn(n).platform, canonicalPlatform(n)], [k, k], n);
    assert.equal(consoleKey('SNES - Genesis'), null, 'two consoles are no one console');
  });
  test('the accounts keep their own names, and a name that is no console stays as it was', () => {
    for (const n of ['steam', 'xbox', 'psn', 'nintendo', 'manual', 'import']) assert.equal(canonicalPlatform(n), n);
    assert.equal(canonicalPlatform('PlayStation'), 'playstation', 'PSN or the first one: not told');
    for (const n of ['dos', 'some-launcher', 'amazon']) assert.equal(canonicalPlatform(n), n);
  });
  test('every key has a name on the web, IGDB ids of its own and games to remember', () => {
    const web = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8').match(/CONSOLE_NAMES = \{([\s\S]*?)\n\};/)[1];
    const owner = new Map();
    for (const c of MORE_CONSOLES) {
      assert.equal(PLAYED_ON[c.key], c.label);
      assert.ok(web.includes(`${c.key}: '${c.label}'`) || web.includes(`'${c.key}': '${c.label}'`), `${c.key} on the web`);
      assert.ok(c.from <= (c.to ?? 9999) && Number(c.out.slice(0, 4)) <= c.from, c.key);
    }
    for (const [k, ids] of Object.entries(systemIds)) for (const id of ids) { assert.ok(!owner.has(id), `${id} is both ${k} and ${owner.get(id)}`); owner.set(id, k); }
    for (const s of systems) assert.ok(classics.some((g) => g.platform === s.key), s.key);
    for (const k of ['nes', 'snes', 'genesis', 'atari2600']) assert.ok(classics.filter((g) => g.platform === k).length >= 25, k);
  });
});

describe('a library saved before the names were known', () => {
  const add = (db, platform, ext, meta = '{}', title = 'x') => {
    const g = Number(db.prepare('INSERT INTO games(title, norm_title, created_at, updated_at) VALUES (?, ?, 0, 0)').run(title, title).lastInsertRowid);
    return Number(db.prepare('INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, first_seen_at, meta) VALUES (NULL, ?, ?, ?, ?, 60, 0, ?)').run(g, platform, ext, title, meta).lastInsertRowid);
  };
  test('each copy takes its console once; a taken place and unknown names stay', () => {
    const db = openDb(':memory:');
    const at = (id) => db.prepare('SELECT platform, playtime_min FROM entries WHERE id = ?').get(id);
    const ids = {
      snes: add(db, 'super-nintendo', 'import:a'), genesis: add(db, 'sega-genesis', 'import:b'), gamegear: add(db, 'game-gear', 'import:c'),
      cut: add(db, 'super-nintendo-entertainment-sys', 'import:d'), typed: add(db, 'turbografx16', 'playthrough:1', JSON.stringify({ played_on: 'TurboGrafx-16' })),
      steam: add(db, 'steam', 'import:e'), other: add(db, 'my-own-machine', 'import:f'), dos: add(db, 'dos', 'import:g'),
      had: add(db, 'nes', 'import:h'), twin: add(db, 'nintendo-entertainment-system', 'import:h'),
    };
    db.prepare("DELETE FROM settings WHERE key = 'platform_names'").run();
    assert.equal(repairPlatforms(db), 5);
    assert.deepEqual(['snes', 'genesis', 'gamegear', 'cut', 'typed', 'steam', 'other', 'dos', 'had', 'twin'].map((k) => at(ids[k]).platform),
      ['snes', 'genesis', 'gamegear', 'snes', 'tg16', 'steam', 'my-own-machine', 'dos', 'nes', 'nintendo-entertainment-system']);
    assert.ok(Object.values(ids).every((id) => at(id).playtime_min === 60), 'no hours change');
    db.prepare("UPDATE entries SET platform = 'sega-genesis' WHERE id = ?").run(ids.genesis);
    assert.equal(repairPlatforms(db), 0, 'once');
    db.close();
  });
});

test('a play added before the names were known can still be undone after them', async () => {
  const { createApp } = await import('../src/server.js');
  const inst = createApp({ dbFile: ':memory:', password: '', log: { info() {}, warn() {}, error() {}, debug() {} }, scheduler: false });
  await new Promise((r) => inst.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${inst.server.address().port}/api/v1`;
  const post = async (path, body) => { const r = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json() }; };
  try {
    const { db } = inst.app;
    const added = await post('/playthroughs/bulk', { rows: [{ title: 'R-Type', platform: 'TurboGrafx-16', minutes: 90, year: 1991, status: 'beaten' }] });
    // (as a version that did not know the console stored it: the copy, and what Undo compares)
    db.prepare("UPDATE entries SET platform = 'turbografx16'").run();
    db.prepare(`UPDATE changes SET data = replace(replace(data, '"platform":"tg16"', '"platform":"turbografx16"'), '\\"platform\\":\\"tg16\\"', '\\"platform\\":\\"turbografx16\\"')`).run();
    assert.ok(db.prepare('SELECT data FROM changes').get().data.includes('turbografx16'));
    db.prepare("DELETE FROM settings WHERE key = 'platform_names'").run();
    assert.equal(repairPlatforms(db), 1);
    assert.equal(db.prepare('SELECT platform FROM entries').get().platform, 'tg16');
    const undone = await post(`/changes/${added.body.change.id}/undo`, {});
    assert.equal(undone.status, 200, JSON.stringify(undone.body));
    assert.equal(db.prepare('SELECT COUNT(*) n FROM entries').get().n, 0);
  } finally { inst.server.closeAllConnections(); inst.close(); }
});

const g = (id, name, platforms, year, votes = 10, more = {}) => ({ id, name, category: 0, platforms: platforms.map(([pid, pname, abbreviation]) => ({ id: pid, name: pname, abbreviation })), first_release_date: Date.UTC(year, 5, 1) / 1000, total_rating_count: votes, ...more });
const SNES = [19, 'Super Nintendo Entertainment System', 'SNES']; const GEN = [29, 'Sega Mega Drive/Genesis', 'Genesis/MegaDrive'];
const GBA = [24, 'Game Boy Advance', 'GBA']; const PS4 = [48, 'PlayStation 4', 'PS4']; const A26 = [59, 'Atari 2600', 'Atari2600']; const PC = [6, 'PC (Microsoft Windows)', 'PC'];

describe('matching a copy on one console', () => {
  const aladdin = [g(1, 'Aladdin', [GBA], 2004, 900), g(2, 'Aladdin', [GEN], 1993, 80), g(3, 'Aladdin', [SNES], 1993, 60)];
  test('its own version of the name, not the best known', () => {
    assert.equal(pickMatch('Aladdin', aladdin, ['snes']).id, 3);
    assert.equal(pickMatch('Aladdin', aladdin, ['genesis']).id, 2);
    assert.equal(matchTitle('Aladdin (SNES)', aladdin, ['snes']).id, 3);
    assert.equal(matchTitle('Aladdin', [aladdin[0]], ['snes']), null, 'none rather than another console’s');
    assert.equal(storeTitle('Halo (Xbox (original))').title, 'Halo');
    assert.equal(storeTitle('Doom (2016)').title, 'Doom');
  });
  test('what the console plays besides its own; accounts as before', () => {
    assert.ok(fits(g(5, 'Tetris', [[33, 'Game Boy', 'Game Boy']], 1989), ['gbc']));
    assert.ok(!fits(g(5, 'Tetris', [[33, 'Game Boy', 'Game Boy']], 1989), ['nes']));
    assert.ok(fits(g(6, 'X', [PS4], 2015), ['snes', 'psn']), 'on either copy');
    assert.ok(fits(g(6, 'X', [SNES], 1992), ['manual']), 'a copy that names no console could be any');
  });
  test('the console a copy names counts, whatever holds it', () => {
    const copy = (platform, system = null) => [1, null, platform, 'x', 0, system];
    assert.deepEqual(copyPlatforms([copy('manual', 'Super Nintendo')]), ['snes']);
    assert.deepEqual(copyPlatforms([copy('manual')]), ['manual']);
    assert.deepEqual(copyPlatforms([copy('manual'), copy('genesis')]), ['genesis']);
    assert.deepEqual(copyPlatforms([copy('retroachievements')], ['SNES/Super Famicom']), ['snes']);
  });
});

describe('the search', () => {
  const lookup = (plain, main) => {
    const asked = [];
    const igdb = Object.create(Igdb.prototype);
    igdb.search = async () => new Map([['x', plain]]);
    igdb.searchMain = async (title, on) => { asked.push([title, on]); return main; };
    return { asked, find: (q) => igdb.lookup(q) };
  };
  const smw = g(10, 'Super Mario World', [SNES], 1990, 1500); const hack = g(11, 'Super Mario World: The Hack', [SNES], 2010, 1);
  test('a game of exactly the name comes first, wherever IGDB put it', async () => {
    const { find } = lookup([hack, g(12, 'Super Mario World', [GBA], 2001, 40), smw], [smw]);
    const r = await find('Super Mario World');
    assert.deepEqual(r.map((x) => x.id), [10, 12, 11]);
  });
  test('a console typed with the title looks there, and is filled in', async () => {
    const { find, asked } = lookup([hack], [g(20, 'Sonic the Hedgehog', [GEN], 1991, 900)]);
    const r = await find('Sonic the Hedgehog on Genesis');
    assert.deepEqual(asked, [['Sonic the Hedgehog', [29]]]);
    assert.equal(r[0].id, 20);
    assert.equal(r[0].played_on, 'Genesis / Mega Drive');
    assert.deepEqual(r[0].platforms, ['Genesis / Mega Drive']);
  });
  test('a list cut at its limit asks for the older machines too', async () => {
    const asked = [];
    const igdb = Object.create(Igdb.prototype);
    const many = Array.from({ length: 50 }, (_, i) => g(100 + i, `Pac-Man Party ${i}`, [PS4], 2015));
    igdb.search = async () => new Map([['x', many.slice(0, 10)]]);
    igdb.searchMain = async (t, on) => { asked.push(on); return on.length ? [g(40, 'Pac-Man', [A26], 1982, 30)] : many.slice(); };
    assert.equal((await igdb.lookup('Pac-Man'))[0].id, 40);
    assert.equal(asked.length, 2);
    assert.ok(asked[1].includes(59) && asked[1].includes(19) && !asked[1].includes(48));
  });
  test('the older machines by the names people use, the newer as IGDB has them', async () => {
    const { find } = lookup([g(30, 'Pitfall!', [A26, PS4, PC], 1982)], []);
    assert.deepEqual((await find('Pitfall!'))[0].platforms, ['Atari 2600', 'PS4', 'PC']);
  });
  test('a title that holds a console’s name is a title', () => {
    for (const t of ['Super Mario Odyssey', 'Dragon Quest', 'Dragon Quest 2', 'Super Mario 64', 'Wii Sports', 'Snes', 'Quest 64']) assert.equal(consoleInSearch(t), null, t);
    assert.deepEqual(consoleInSearch('Pitfall (Atari 2600)'), { title: 'Pitfall', key: 'atari2600' });
    assert.deepEqual(consoleInSearch('beat saber on quest'), { title: 'beat saber', key: 'quest' });
    for (const t of ['Super Mario Odyssey', 'Dragon Quest', 'Quest 64']) assert.equal(memorySearch(t, systems).platform, '', t);
    assert.equal(memorySearch('mario snes', systems).platform, 'snes');
  });
});

test('old games are found by every name of their console', () => {
  const lost = [];
  for (const s of systems) {
    const game = classics.find((g) => g.platform === s.key);
    for (const name of [s.label, ...s.aliases]) for (const q of [name, `${game.title} on ${name}`]) {
      const key = q.toLowerCase().replace(/[^a-z0-9]/g, '');
      if (key.endsWith('on64') || key === '64') continue; // (a 64 is the title's)
      if (!classics.filter(memorySearch(q, systems).test).some((g) => g.platform === s.key)) lost.push(`${s.key}: ${q}`);
    }
  }
  assert.deepEqual(lost, []);
  const first = (q) => classics.filter(memorySearch(q, systems).test).map((g) => `${g.platform}:${g.title}`);
  for (const q of ['super metroid super nintendo', 'super famicom super metroid', 'super metroid on my snes', 'nintendo snes super metroid']) assert.deepEqual(first(q), ['snes:Super Metroid'], q);
  for (const q of ['combat 2600', 'combat on 2600', 'atari combat']) assert.ok(first(q).includes('atari2600:Combat'), q);
  assert.ok(first('altered beast mega drive').includes('genesis:Altered Beast'));
  assert.ok(first('xbox halo').includes('xbox_og:Halo: Combat Evolved'));
  assert.ok(first('halo xbox').every((g) => g.startsWith('xbox_og:')));
  assert.ok(first('atari coll').includes('evercade:Atari Collection 1'));
  // words of titles stay the title's
  for (const t of ['Nintendo World Cup', 'PlayStation All-Stars Battle Royale', 'DC Universe Online', 'Xbox Fitness', 'Mario 64', 'Skate 360', 'Next Gen']) assert.equal(memorySearch(t, systems).platform, '', t);
  assert.ok(!first('mario 64').includes('n64:Mario Party'));
});

test('the web finds a console’s shelf, and RetroAchievements’ names', () => {
  for (const [q, k] of [['atari', 'atari2600'], ['super nintendo games', 'snes'], ['my sega genesis', 'genesis'], ['game gear', 'gamegear'], ['turbografx-16', 'tg16'], ['nintendo', 'nes'], ['commodore 64', 'c64'], ['game & watch', 'gamewatch'], ['sfc', 'snes'], ['gb games', 'gb']]) assert.equal(consoleQuery(q), k, q);
  assert.equal(consoleQuery('dragon quest'), null);
  const labels = Object.fromEntries(systems.map((s) => [s.key, s.label]));
  const got = retroClues({ Results: [{ ConsoleName: 'PC Engine/TurboGrafx-16', Title: 'R-Type', NumAwarded: 3 }, { ConsoleName: 'Atari 2600', Title: 'Pitfall!', NumAwarded: 1 }, { ConsoleName: 'Game Gear', Title: 'Columns', NumAwarded: 1 }] }, classics, labels);
  assert.deepEqual([...got.keys()].sort(), ['atari2600:Pitfall!', 'gamegear:Columns', 'tg16:R-Type']);
});

test('the consoles a year is offered', () => {
  const keys = (y) => consolesOfYear(y).map((c) => c.platform);
  assert.ok(keys(1983).includes('atari2600') && keys(1983).includes('colecovision'));
  assert.ok(['snes', 'genesis'].every((k) => keys(1993).includes(k)));
  assert.ok(!keys(1994).includes('jaguar') && !keys(2020).includes('stadia'), 'the lesser known are typed, not offered');
});
