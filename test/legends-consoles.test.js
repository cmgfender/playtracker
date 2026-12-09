// Console generations hold what was played on their consoles in their own years (until the next
// generation began): a typed playthrough's console, the
// devices Xbox lists, PlayStation's format, Nintendo's console; play on a PC is no generation's,
// and play logged by hand goes where the game's own copies (or IGDB's consoles) say. Found eras
// follow the console too: "The Nintendo 64 years", "The PlayStation and Nintendo 64 years".
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { generationEnds } from '../src/services/legends/members.js';
import { copyConsoles, gameConsoles, playConsole, playGeneration, playPlace } from '../src/services/legends/consoles.js';
import { GENERATIONS } from '../src/data/legends/generations.js';
import { PLAYED_ON } from '../src/services/playedon.js';
import { readFileSync } from 'node:fs';
import { clock, local, startApp, guardNetwork, restoreNetwork, addGame } from './suite/helpers/sessions-stats-harness.js';

const gen = (i) => (i == null ? null : GENERATIONS[i].id);
const none = gameConsoles([], []);

describe('the console a play was on', () => {
  test('every console Vestigo knows is in one generation, and named the same on the web', () => {
    const keys = GENERATIONS.flatMap((g) => g.keys);
    assert.equal(new Set(keys).size, keys.length, 'no console in two generations');
    for (const k of keys) assert.ok(PLAYED_ON[k], `${k} is a console you can type`);
    for (const k of Object.keys(PLAYED_ON)) if (!['pc', 'mac', 'steam', 'mobile', 'arcade', 'xbox', 'other'].includes(k)) assert.ok(keys.includes(k), `${k} has a generation`);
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

describe('when a generation ended for you', () => {
  const at = (pairs) => new Map(pairs.map(([ym, by]) => [ym, new Map(Object.entries(by).map(([k, v]) => [GENERATIONS.findIndex((g) => g.id === k), v]))]));
  const end = (monthly, id) => generationEnds(monthly)[GENERATIONS.findIndex((g) => g.id === id)];
  test('when your play moved to newer consoles, never before they came out, at most two years after', () => {
    // the PS2 all through 2006 (the 360 was out), then the 360 from March 2007
    const kept = at([['2006-06', { gen6: 600 }], ['2007-01', { gen6: 300 }], ['2007-03', { gen6: 100, gen7: 900 }]]);
    assert.equal(end(kept, 'gen6'), '2007-03-01');
    // a 360 bought before the PS3 era began cannot end the PS2's before its day
    assert.equal(end(at([['2005-11', { gen6: 10, gen7: 600 }]]), 'gen6'), '2005-11-22');
    // never moved on: two years after the next consoles came out
    assert.equal(end(at([['2006-06', { gen6: 600 }]]), 'gen6'), '2007-11-22');
    assert.equal(end(at([]), 'gen9'), null, 'the current one is still going');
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
    await play(id.mario, 'n64', '1996-01-01T12:00', '1997-12-31T12:00', 50);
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
