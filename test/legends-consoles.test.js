// Console generations hold what was played on their consoles in their own years (until the next
// generation began): a typed playthrough's console, the
// devices Xbox lists, PlayStation's format, Nintendo's console; play on a PC is no generation's,
// and play logged by hand goes where the game's own copies (or IGDB's consoles) say. Found eras
// follow the console too: "The Nintendo 64 years", "The PlayStation and Nintendo 64 years".
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { consoleEnds, generationEnds } from '../src/services/legends/members.js';
import { copyConsoles, gameConsoles, playConsole, playGeneration, playPlace } from '../src/services/legends/consoles.js';
import { lifeEras } from '../src/services/legends/eras.js';
import { GENERATIONS } from '../src/data/legends/generations.js';
import { PLAYED_ON } from '../src/services/playedon.js';
import { MORE_CONSOLES } from '../src/data/consoles.js';
import { readFileSync } from 'node:fs';
import { clock, local, startApp, guardNetwork, restoreNetwork, addGame } from './suite/helpers/sessions-stats-harness.js';

const gen = (i) => (i == null ? null : GENERATIONS[i].id);
// (a home computer or a headset is no console generation's)
const COMPUTERS = new Set(MORE_CONSOLES.filter((c) => !c.gen).map((c) => c.key));
const none = gameConsoles([], []);

describe('the console a play was on', () => {
  test('every console Vestigo knows is in one generation, and named the same on the web', () => {
    const keys = GENERATIONS.flatMap((g) => g.keys);
    assert.equal(new Set(keys).size, keys.length, 'no console in two generations');
    for (const k of keys) assert.ok(PLAYED_ON[k], `${k} is a console you can type`);
    for (const k of Object.keys(PLAYED_ON)) if (!['pc', 'mac', 'steam', 'mobile', 'arcade', 'xbox', 'other'].includes(k) && !COMPUTERS.has(k)) assert.ok(keys.includes(k), `${k} has a generation`);
    // (public/app.js needs a browser: its CONSOLE_NAMES read as text; switch is a platform of its own there)
    const web = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8').match(/CONSOLE_NAMES = \{([\s\S]*?)\n\};/)[1];
    for (const k of keys.filter((x) => x !== 'switch')) assert.match(web, new RegExp(`(?:^|[\\s,{'])${k}'?: '`), `${k} has a name on the web`);
  });

  test('a typed console is that console, whenever it was played', () => {
    assert.equal(gen(playGeneration(copyConsoles('n64'), none, '2015-06-01')), 'gen5', 'an N64 played in 2015 is still the N64');
    assert.equal(gen(playGeneration(copyConsoles('ps2'), none, '2001-01-01')), 'gen6');
    assert.equal(gen(playGeneration(copyConsoles('x360'), none, null)), 'gen7');
  });

  test('Xbox by the devices it lists, the newest out on the day; a PC-only title is no console', () => {
    const both = copyConsoles('xbox', { devices: ['XboxOne', 'XboxSeries', 'PC'] });
    assert.equal(playConsole(both, none, '2019-05-01'), 'xone');
    assert.equal(playConsole(both, none, '2023-05-01'), 'xsx');
    assert.equal(playConsole(copyConsoles('xbox', JSON.stringify({ devices: ['Xbox360'] })), none, '2022-01-01'), 'x360', 'a 360 game on a later console is the 360\'s');
    const pcOnly = copyConsoles('xbox', { devices: ['PC'] });
    assert.deepEqual([playConsole(pcOnly, none, '2022-01-01'), playPlace(pcOnly, none, '2022-01-01')], [null, 'pc']);
    assert.equal(playConsole(copyConsoles('xbox', {}), none, '2003-01-01'), 'xbox_og', 'no devices: the Xbox of the day');
  });

  test('PlayStation by the format, Nintendo by the console it names, Steam on none', () => {
    assert.equal(playConsole(copyConsoles('psn', { category: 'ps4_game' }), none, '2024-01-01'), 'ps4');
    assert.equal(playConsole(copyConsoles('psn', { category: 'ps5_native_game' }), none, '2024-01-01'), 'ps5');
    const sw = copyConsoles('nintendo', { device: 'HAC+BEE' });
    assert.deepEqual([playConsole(sw, none, '2024-01-01'), playConsole(sw, none, '2025-08-01')], ['switch', 'switch2']);
    assert.deepEqual([playConsole(copyConsoles('steam'), none, '2010-01-01'), playPlace(copyConsoles('steam'), none, '2010-01-01')], [null, 'steam']);
  });

  test('play that names no console: the game\'s own copies, else IGDB\'s consoles unless it is on PC too', () => {
    const manual = copyConsoles('manual');
    assert.equal(playConsole(manual, gameConsoles(['Nintendo 64', 'Xbox 360'], ['n64']), '2020-01-01'), 'n64', 'its own copy decides');
    assert.equal(playConsole(manual, gameConsoles(['Nintendo 64', 'Xbox 360']), '1999-01-01'), 'n64', 'IGDB: what was out then');
    assert.equal(playConsole(manual, gameConsoles(['Nintendo 64', 'Xbox 360']), '2010-01-01'), 'x360');
    assert.equal(playConsole(manual, gameConsoles(['Xbox']), '2003-01-01'), 'xbox_og', 'IGDB\'s "Xbox" is the first one');
    assert.equal(playConsole(manual, gameConsoles(['PlayStation', 'PC (Microsoft Windows)']), '1998-01-01'), null, 'on PC too: no telling');
    assert.equal(playConsole(manual, none, '1998-01-01'), null);
  });
});

describe('when a console\'s era ended for you', () => {
  const at = (pairs) => new Map(pairs.map(([ym, by]) => [ym, new Map(Object.entries(by))]));
  test('when your play moved to the next console in its line for good, never before it came out, at most two years after', () => {
    // the PS2 all through 2006 (the PS3 came out in November), then the PS3 from March 2007
    assert.equal(consoleEnds(at([['2006-06', { ps2: 600 }], ['2007-01', { ps2: 300 }], ['2007-03', { ps2: 100, ps3: 900 }], ['2007-04', { ps3: 900 }], ['2007-05', { ps3: 900 }]])).get('ps2'), '2007-03-01');
    // a PS3 bought on its day cannot end the PS2's before it came out
    assert.equal(consoleEnds(at([['2006-11', { ps2: 10, ps3: 600 }], ['2006-12', { ps3: 600 }], ['2007-01', { ps3: 600 }]])).get('ps2'), '2006-11-11');
    // never moved on: two years after its successor came out
    assert.equal(consoleEnds(at([['2007-06', { ps2: 600 }]])).get('ps2'), '2008-11-11');
    assert.equal(consoleEnds(at([])).get('ps5'), null, 'the current one is still going');
  });
  test('a weekend with a new console is not a move; play on another line is not either', () => {
    // a PS5 for Astro\'s Playroom in December, then back to the PS4 for a year
    const back = at([['2020-11', { ps4: 900 }], ['2020-12', { ps5: 480 }], ...['2021-01', '2021-02', '2021-03', '2021-04'].map((m) => [m, { ps4: 600 }]), ['2022-02', { ps5: 600 }], ['2022-03', { ps5: 600 }], ['2022-04', { ps5: 600 }]]);
    assert.equal(consoleEnds(back).get('ps4'), '2022-02-01');
    // the last months on record lead the newer way: moved on, though fewer than three are left
    assert.equal(consoleEnds(at([['2021-01', { ps4: 600 }], ['2021-02', { ps5: 600 }]])).get('ps4'), '2021-02-01');
    // a Switch and a PS5 side by side: the PS5 is no Switch of yours
    assert.equal(consoleEnds(at([['2021-01', { switch: 60, ps5: 900 }], ['2021-02', { switch: 60, ps5: 900 }], ['2021-03', { switch: 60, ps5: 900 }]])).get('switch'), '2027-06-05');
  });
  test('a generation ends with the last of its consoles you played', () => {
    const ends = consoleEnds(at([['2014-01', { '3ds': 600, ps3: 60 }], ['2014-02', { ps4: 600, '3ds': 60 }], ['2014-03', { ps4: 600 }], ['2014-04', { ps4: 600 }]]));
    const gen = generationEnds(ends, new Set(['3ds', 'ps3', 'ps4']));
    const of = (id) => gen[GENERATIONS.findIndex((g) => g.id === id)];
    assert.equal(of('gen7'), '2014-02-01', 'the PS3: when the PS4 took over');
    assert.equal(of('gen8'), '2022-11-12', 'the PS4 never gave way, and the 3DS is the Switch\'s line: the later of their two years');
    assert.equal(of('gen6'), '2005-11-22', 'not played: its own time');
  });
});

describe('generations and found eras in a library', () => {
  let h; const id = {};
  const NOW = local(2026, 3, 18, 15);
  before(async () => {
    guardNetwork();
    clock.install(NOW);
    h = await startApp();
    const meta = h.db.prepare("INSERT INTO game_meta(game_id, igdb_id, matched_by, name, release_date, fetched_at) VALUES (?, ?, 'title', ?, ?, 0)");
    const tag = h.db.prepare("INSERT INTO game_tags(game_id, kind, name) VALUES (?, 'platform', ?)");
    let n = 1;
    const add = async (title, year, platforms) => {
      const g = await addGame(h, title);
      meta.run(g, n++, title, Date.UTC(year, 5, 15));
      for (const p of platforms) tag.run(g, p);
      return g;
    };
    const play = (g, platform, from, to, hours) => h.post(`/games/${g}/playthroughs`, { platform, first_played_at: from, last_played_at: to, minutes: hours * 60 });
    id.banjo = await add('Banjo-Kazooie', 1998, ['Nintendo 64', 'Xbox 360']);
    id.mario = await add('Super Mario 64', 1996, ['Nintendo 64']);
    id.golden = await add('GoldenEye 007', 1997, ['Nintendo 64']);
    id.crash = await add('Crash Bandicoot', 1996, ['PlayStation']);
    id.ff7 = await add('Final Fantasy VII', 1997, ['PlayStation', 'PC (Microsoft Windows)']);
    id.halo = await add('Halo 3', 2007, ['Xbox 360']);
    id.forza = await add('Forza Horizon 5', 2021, ['Xbox One', 'Xbox Series X|S', 'PC (Microsoft Windows)']);
    // the N64 and the PlayStation half and half; then the N64 years; the Xbox 360 years
    await play(id.mario, 'n64', '1996-09-26T12:00', '1997-12-31T12:00', 50);
    await play(id.crash, 'PS1', '1996-01-01T12:00', '1997-12-31T12:00', 50);
    await play(id.banjo, 'n64', '1998-01-01T12:00', '1999-12-31T12:00', 100);
    // Shadow of the Colossus on a PS2 in 2006, after the 360 came out but before you had one: still the PS2's era
    id.sotc = await add('Shadow of the Colossus', 2005, ['PlayStation 2']);
    await play(id.sotc, 'ps2', '2006-02-01T12:00', '2006-05-31T12:00', 20);
    // GoldenEye on the N64 in 2005, years after you moved on: in no era
    await play(id.golden, 'n64', '2005-01-01T12:00', '2005-03-31T12:00', 20);
    await play(id.halo, 'Xbox 360', '2008-01-01T12:00', '2009-12-31T12:00', 100);
    await play(id.banjo, 'x360', '2009-03-01T12:00', '2009-03-31T12:00', 10);
    // Final Fantasy VII from 1997, played on Steam in 2015: no part of the PlayStation's era
    // Forza: an Xbox account's copy, listed for One and Series, last played in 2023
    const ins = h.db.prepare('INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, last_played_at, first_seen_at, meta) VALUES (NULL, ?, ?, ?, ?, ?, ?, ?, ?)');
    ins.run(id.ff7, 'steam', 'ff7', 'Final Fantasy VII', 1200, local(2015, 6, 1, 20), NOW, '{}');
    ins.run(id.forza, 'xbox', 'forza', 'Forza Horizon 5', 300, local(2023, 6, 1, 20), NOW, JSON.stringify({ devices: ['XboxOne', 'XboxSeries', 'PC'] }));
  });
  after(async () => { await h?.close(); clock.uninstall(); restoreNetwork(); });

  test('a generation holds what was played on its consoles', async () => {
    const l = await h.get('/legends');
    const g = Object.fromEntries(l.generations.map((x) => [x.id, [x.games, x.minutes]]));
    assert.deepEqual(g, { gen5: [3, 12000], gen6: [1, 1200], gen7: [2, 6600], gen9: [1, 300] });
    const ps2 = await h.get('/legends/generation/gen6');
    assert.equal(ps2.chapters.find((c) => c.id === 'began').parts.map((p) => (typeof p === 'string' ? p : p.t ?? `<${p.d}>`)).join(''),
      'It ran from <2000-03-04> to <2005-11-22>. You stayed with it until <2006-05-31>. You played 1 game on its consoles in its day. The first on record: Shadow of the Colossus, around <2006-02-01>.');
    const ps = await h.get('/legends/generation/gen5');
    assert.deepEqual(ps.games.map((x) => [x.title, x.minutes]).sort(), [['Banjo-Kazooie', 6000], ['Crash Bandicoot', 3000], ['Super Mario 64', 3000]]);
    assert.ok(!ps.games.some((x) => x.title === 'Final Fantasy VII'), 'played on Steam: not the PlayStation\'s');
    assert.ok(!ps.games.some((x) => x.title === 'GoldenEye 007'), 'the N64 in 2005: long after its era');
    assert.ok(!ps.chapters.some((c) => c.id === 'after'), 'nothing in an era comes after it');
    const x360 = await h.get('/legends/generation/gen7');
    assert.deepEqual(x360.games.map((x) => [x.title, x.minutes]), [['Halo 3', 6000], ['Banjo-Kazooie', 600]], 'the Banjo-Kazooie port, on the 360');
  });

  test('found eras: a console\'s years, and a generation\'s consoles together', async () => {
    const l = await h.get('/legends');
    const s = l.suggested.filter((x) => !x.key.startsWith('game:')).map((x) => [x.key, x.name, x.from, x.to]).sort();
    assert.deepEqual(s, [
      ['generation:gen5:1996', 'The Nintendo 64 and PlayStation years', '1996-01-01', '1997-12-31'],
      ['platform:n64:1998', 'The Nintendo 64 years', '1998-01-01', '1999-12-31'],
      ['platform:x360:2008', 'The Xbox 360 years', '2008-01-01', '2009-12-31'],
    ].sort());
    assert.deepEqual(await h.post('/legends/eras/suggestions/dismiss', { key: 'generation:gen5:1996' }), { ok: true });
    assert.ok(!(await h.get('/legends')).suggested.some((x) => x.key === 'generation:gen5:1996'));
  });
});

describe('handhelds, the Switch, and old games on new consoles', () => {
  let h; const id = {};
  before(async () => {
    guardNetwork();
    clock.install(local(2026, 11, 10, 15));
    h = await startApp();
    const meta = h.db.prepare("INSERT INTO game_meta(game_id, igdb_id, matched_by, name, release_date, fetched_at) VALUES (?, ?, 'title', ?, ?, 0)");
    let n = 1;
    const add = async (title, year) => { const g = await addGame(h, title); meta.run(g, n++, title, Date.UTC(year, 5, 15)); return g; };
    const play = (g, platform, from, to, hours) => h.post(`/games/${g}/playthroughs`, { platform, first_played_at: from, last_played_at: to, minutes: hours * 60 });
    id.red = await add('Pokemon Red', 1998); await play(id.red, 'gb', '1998-10-01T12:00', '1999-06-30T12:00', 120);
    id.gold = await add('Pokemon Gold', 2000); await play(id.gold, 'gbc', '2000-10-15T12:00', '2001-05-30T12:00', 150);
    id.mk = await add('Mario Kart DS', 2005); await play(id.mk, 'nds', '2005-01-01T12:00', '2005-10-30T12:00', 80);
    id.oot = await add('Ocarina of Time 3D', 2011); await play(id.oot, '3ds', '2011-07-01T12:00', '2012-08-30T12:00', 60);
    id.land = await add('Nintendo Land', 2012); await play(id.land, 'wiiu', '2012-12-01T12:00', '2013-10-30T12:00', 50);
    id.totk = await add('Tears of the Kingdom', 2023); await play(id.totk, 'switch', '2023-05-12T12:00', '2024-12-30T12:00', 250);
    // a PS5 from December 2020 (a weekend of Astro's Playroom), then a PS4 game from PlayStation's list until 2023:
    // PlayStation names the game's format, and you had a PS5 by then
    id.astro = await add("Astro's Playroom", 2020); await play(id.astro, 'ps5', '2020-12-01T12:00', '2020-12-31T12:00', 8);
    id.gow = await add('God of War', 2018);
    // an Xbox One from 2014, and an Xbox 360 game from Xbox's list last played in 2016
    id.forza = await add('Forza Horizon 2', 2014); await play(id.forza, 'xone', '2014-01-01T12:00', '2014-12-31T12:00', 100);
    id.fable = await add('Fable II', 2008);
    const ins = h.db.prepare('INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, last_played_at, first_seen_at, meta) VALUES (NULL, ?, ?, ?, ?, ?, ?, ?, ?)');
    ins.run(id.gow, 'psn', 'gow', 'God of War', 200 * 60, local(2023, 3, 30, 20), local(2026, 11, 10, 15), JSON.stringify({ category: 'ps4_game' }));
    ins.run(id.fable, 'xbox', 'fable', 'Fable II', 30 * 60, local(2016, 5, 1, 20), local(2026, 11, 10, 15), JSON.stringify({ devices: ['Xbox360'] }));
  });
  after(async () => { await h?.close(); clock.uninstall(); restoreNetwork(); });

  test('every handheld and the Switch in its own years: the Game Boy is the 16-bit era\'s, the Switch the PS4 era\'s until the Switch 2', async () => {
    const games = async (gid) => (await h.get(`/legends/generation/${gid}`)).games.map((x) => x.title).sort();
    assert.deepEqual(await games('gen4'), ['Pokemon Red']);
    assert.deepEqual(await games('gen5'), ['Pokemon Gold']);
    assert.deepEqual(await games('gen7'), ['Mario Kart DS'], 'the DS in 2005, the year before the Xbox 360 generation began');
    assert.deepEqual(await games('gen8'), ['Fable II', 'Forza Horizon 2', 'Nintendo Land', 'Ocarina of Time 3D', 'Tears of the Kingdom']);
  });

  test('a PS4 game once you had a PS5, and an Xbox 360 game once you had an Xbox One, are the newer console\'s', async () => {
    const g9 = await h.get('/legends/generation/gen9');
    assert.deepEqual(g9.games.map((x) => [x.title, x.minutes]).sort(), [["Astro's Playroom", 480], ['God of War', 12000]]);
    const g8 = await h.get('/legends/generation/gen8');
    assert.ok(g8.games.some((x) => x.title === 'Fable II'), 'Fable II on the Xbox One');
    const l = await h.get('/legends');
    const inGens = l.generations.reduce((a, g) => a + g.minutes, 0);
    assert.equal(inGens, l.career.minutes, 'every hour on a console is in a generation');
    assert.equal(l.off_console, null, 'nothing played on a computer');
  });

  test('platform legends are consoles: a PS4 game on your PS5 is the PS5\'s, a 360 game on your One the One\'s', async () => {
    const l = await h.get('/legends');
    const by = Object.fromEntries(l.platforms.map((p) => [p.id, p]));
    // every console played on, by its own name, not one PlayStation and one Xbox
    assert.deepEqual(Object.keys(by).sort(), ['3ds', 'gb', 'gbc', 'nds', 'ps5', 'switch', 'wiiu', 'xone']);
    assert.deepEqual([by.ps5.name, by.ps5.games, by.ps5.minutes], ['PlayStation 5', 2, 12480], 'God of War (a PS4 game) played once you had the PS5');
    assert.deepEqual([by.xone.name, by.xone.games, by.xone.minutes], ['Xbox One', 2, 7800], 'Fable II (an Xbox 360 game) last played on the One');
    assert.equal(l.platforms.reduce((a, p) => a + p.minutes, 0), l.career.minutes, 'every hour is on one platform, once');
    const ps5 = await h.get('/legends/platform/ps5');
    assert.deepEqual([ps5.name, ps5.tagline, ps5.games.map((x) => x.title).sort()], ['PlayStation 5', 'Everything you played on it', ["Astro's Playroom", 'God of War']]);
    assert.equal(ps5.standing.rank, 2, 'ranked among the platforms');
    // a link to the account's platform (an older page, a bookmark) still opens everything on it
    const psn = await h.get('/legends/platform/psn');
    assert.deepEqual([psn.name, psn.games.map((x) => x.title)], ['PlayStation', ['God of War']]);
  });

  test('a generation says what came next: the first game on later consoles', async () => {
    const g = await h.get('/legends/generation/gen8');
    const next = g.chapters.find((c) => c.id === 'next');
    assert.equal(next.parts.map((p) => (typeof p === 'string' ? p : p.t ?? p.b ?? `<${p.d}>`)).join(''), "The next consoles came into your life in <2020-12-01>: Astro's Playroom on the PlayStation 5.");
    assert.ok(!(await h.get('/legends/generation/gen9')).chapters.some((c) => c.id === 'next'), 'the current one has no next');
  });
});

describe('eras the hours mark by themselves', () => {
  const life = (fill, today = '2022-01-15') => {
    const m = new Map();
    for (let y = 2017; y <= 2021; y++) for (let mo = 1; mo <= 12; mo++) m.set(`${y}-${String(mo).padStart(2, '0')}`, { total: fill(y, mo) * 60 });
    return lifeEras(m, today);
  };
  test('a busy spring, and quiet months you came back from', () => {
    const out = life((y, mo) => (y === 2018 && mo >= 3 && mo <= 11 ? 1 : y === 2020 && mo >= 3 && mo <= 5 ? 90 : 30));
    assert.deepEqual(out.map((e) => [e.key, e.name, e.from, e.to]), [
      ['surge:all:2020', 'The busy spring of 2020', '2020-03-01', '2020-05-31'],
      ['quiet:all:2018', 'The quiet months of 2018', '2018-03-01', '2018-11-30'],
    ]);
    assert.equal(out[0].why, '3 times your usual month: 90 hours a month against 30 hours');
    assert.match(out[1].why, /^Only 9 hours in 9 months, against 30 hours in a usual month\. You came back in December 2018$/);
  });
  test('an hour in all is "1 hour"', () => {
    const [quiet] = life((y, mo) => (y === 2018 && mo >= 3 && mo <= 11 ? (mo === 5 ? 1.2 : 0) : 30));
    assert.match(quiet.why, /^Only 1 hour in 9 months, against 30 hours in a usual month\./);
  });
  test('not a busy pair of months, nor the quiet you are still in, nor a record too short or too light to have a usual', () => {
    assert.deepEqual(life((y, mo) => (y === 2020 && mo <= 2 ? 90 : 30)), []);
    assert.deepEqual(life((y) => (y === 2021 ? 0 : 30)), []);
    assert.deepEqual(life(() => 2), []);
  });
});
