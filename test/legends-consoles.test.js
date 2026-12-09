// Console generations hold what was played on their consoles: a typed playthrough's console, the
// devices Xbox lists, PlayStation's format, Nintendo's console; play on a PC is no generation's,
// and play logged by hand goes where the game's own copies (or IGDB's consoles) say. Found eras
// follow the console too: "The Nintendo 64 years", "The PlayStation and Nintendo 64 years".
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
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
    id.oot = await add('The Legend of Zelda: Ocarina of Time', 1998, ['Nintendo 64']);
    id.crash = await add('Crash Bandicoot: Warped', 1998, ['PlayStation']);
    id.ff7 = await add('Final Fantasy VII', 1997, ['PlayStation', 'PC (Microsoft Windows)']);
    id.halo = await add('Halo 3', 2007, ['Xbox 360']);
    id.forza = await add('Forza Horizon 5', 2021, ['Xbox One', 'Xbox Series X|S', 'PC (Microsoft Windows)']);
    // the N64 years; then the N64 and the PlayStation half and half; the Xbox 360 years
    await play(id.banjo, 'n64', '1998-01-01T12:00', '1999-12-31T12:00', 100);
    await play(id.oot, 'n64', '2000-01-01T12:00', '2001-12-31T12:00', 50);
    await play(id.crash, 'PS1', '2000-01-01T12:00', '2001-12-31T12:00', 50);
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
    assert.deepEqual(g, { gen5: [3, 12000], gen7: [2, 6600], gen9: [1, 300] });
    const ps = await h.get('/legends/generation/gen5');
    assert.deepEqual(ps.games.map((x) => [x.title, x.minutes]).sort(), [['Banjo-Kazooie', 6000], ['Crash Bandicoot: Warped', 3000], ['The Legend of Zelda: Ocarina of Time', 3000]]);
    assert.ok(!ps.games.some((x) => x.title === 'Final Fantasy VII'), 'played on Steam: not the PlayStation\'s');
    const x360 = await h.get('/legends/generation/gen7');
    assert.deepEqual(x360.games.map((x) => [x.title, x.minutes]), [['Halo 3', 6000], ['Banjo-Kazooie', 600]], 'the Banjo-Kazooie port, on the 360');
  });

  test('found eras: a console\'s years, and a generation\'s consoles together', async () => {
    const l = await h.get('/legends');
    const s = l.suggested.filter((x) => !x.key.startsWith('game:')).map((x) => [x.key, x.name, x.from, x.to]).sort();
    assert.deepEqual(s, [
      ['generation:gen5:2000', 'The Nintendo 64 and PlayStation years', '2000-01-01', '2001-12-31'],
      ['platform:n64:1998', 'The Nintendo 64 years', '1998-01-01', '1999-12-31'],
      ['platform:x360:2008', 'The Xbox 360 years', '2008-01-01', '2009-12-31'],
    ].sort());
    assert.deepEqual(await h.post('/legends/eras/suggestions/dismiss', { key: 'generation:gen5:2000' }), { ok: true });
    assert.ok(!(await h.get('/legends')).suggested.some((x) => x.key === 'generation:gen5:2000'));
  });
});
