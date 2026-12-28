// World of Warcraft add-ons (Broker Played Time, SavedInstances, DataStore): the tables they save are read,
// never run, and a character's time counts once however many add-ons, factions or copies of a file list it.
import { describe, test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/server.js';
import { appFiles } from '../src/services/launchers.js';
import { readLua } from '../src/services/luatable.js';
import { appFile } from '../public/chosenfile.js';

const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const at = (s) => Date.parse(s) / 1000;
const ROOT = 'World of Warcraft/_retail_/WTF/Account/ME#1/SavedVariables';
// (as the game writes them: a tab a level, a comma after each value)
const broker = (people = { Thrall: 360_000, Jaina: 90_000 }, seen = at('2026-12-20T21:00:00Z')) => `
BrokerPlayedTimeDB = {
	["classIcons"] = false,
	["onlyCurrentRealm"] = false,
	["levels"] = true,
	["Azjol-Nerub"] = {
		["Horde"] = {
${Object.entries(people).map(([name, t]) => `			["${name}"] = {\n				["timePlayed"] = ${t},\n				["class"] = "SHAMAN",\n				["level"] = 80,\n				["timeUpdated"] = ${seen},\n			},`).join('\n')}
			["Fresh"] = {
				["timePlayed"] = 0,
				["class"] = "MAGE",
				["level"] = 1,
				["timeUpdated"] = 0,
			},
		},
	},
	["factionIcons"] = false,
}
`;
const instances = (toons) => `
SavedInstancesDB = {
	["DBVersion"] = 12,
	["History"] = {
	},
	["Toons"] = {
${Object.entries(toons).map(([who, [t, seen]]) => `		["${who}"] = {\n			["PlayedTotal"] = ${t},\n			["PlayedLevel"] = 12,\n			["Class"] = "MAGE",\n			["LastSeen"] = ${seen},\n			["currency"] = {\n				[1166] = {\n					["amount"] = 1.5e+20,\n				},\n			},\n		},`).join('\n')}
	},
}
`;
const datastore = (list) => `
DataStore_Characters_Info = {
${list.map(([name, t, seen], i) => `	{\n		["name"] = "${name}",\n		["BaseInfo"] = 6442451024,\n		["lastLogoutTimestamp"] = 5000000000,\n		["played"] = ${t},\n		["lastUpdate"] = ${seen},\n		["bindLocation"] = "Stormwind \\"City\\"",\n	}, -- [${i + 1}]`).join('\n')}
}
DataStore_Characters_GuildRanks = nil
DataStore_Characters_Options = {
	["HideRealPlayTime"] = false,
}
`;
const read = (all) => appFiles(Object.entries(all).map(([name, text]) => ({ name, text })));
const totals = (all) => read(all).rows.map((r) => [r.title, r.platform, r.playtime_minutes, r.last_played?.slice(0, 10)]);

describe('the Lua tables an add-on saves', () => {
  test('text, numbers, lists and comments', () => {
    const v = readLua('\uFEFF-- made by the game\nA = {\n\t"one", -- [1]\n\t["two"] = -2.5e+3,\n\tthree = 0x1F,\n\t[7] = { }, [-1] = true; --[[ a, } ]] nil, "\\"q\\" \\\\ \\n \\195\\169",\n}\nB = false\nC = -1.#IND\nD = inf --[==[ x ]] ]==]');
    assert.deepEqual([...v.get('A')].map(([k, x]) => [k, x instanceof Map ? 'table' : x]), [['1', 'one'], ['two', -2500], ['three', 31], ['7', 'table'], ['-1', true], ['2', null], ['3', '"q" \\ \n Ã©']]);
    assert.deepEqual([v.get('B'), v.get('C'), v.get('D')], [false, null, null]);
    assert.deepEqual([...readLua('X = { ["__proto__"] = { ["a"] = 1 } }').get('X').keys()], ['__proto__']);
    assert.equal({}.a, undefined);
  });
  test('code is refused and never run, and so is a file cut short', () => {
    for (const bad of ['local a = 1', 'A = os.time()', 'A = {', 'A = { ["x"] = 1', 'A = "open', 'A = 1 + 1', 'A = { 1 2 }', 'function f() end', 'A = { [nil] = 1 }', '}', 'A', `A = ${'{'.repeat(5000)}`, 'A = {}, 3', 'A = 12abc', broker().slice(0, -20)]) {
      assert.throws(() => readLua(bad), (e) => e.status === 400 && /damaged or cut short/.test(e.message), bad.slice(0, 40));
    }
  });
});

describe('which add-on, and whose time', () => {
  test('Broker Played Time: every character of an account is one game', () => {
    const r = read({ [`${ROOT}/Broker_PlayedTime.lua`]: broker() });
    assert.deepEqual([r.source_app, r.counts, r.notes], ['World of Warcraft', true, ['2 characters were added up as World of Warcraft.']]);
    assert.deepEqual(totals({ [`${ROOT}/Broker_PlayedTime.lua`]: broker() }), [['World of Warcraft', 'battlenet', 7500, '2026-12-20']]);
    assert.deepEqual(totals({ 'Broker_PlayedTime.lua': broker() }), [['World of Warcraft', 'battlenet', 7500, '2026-12-20']], 'the file on its own');
  });
  test('SavedInstances and DataStore', () => {
    assert.deepEqual(totals({ [`${ROOT}/SavedInstances.lua`]: instances({ 'Thrall - Azjol-Nerub': [360_000, at('2026-11-02T10:00:00Z')], 'Jaina - Dalaran': [60, at('2020-01-01T00:00:00Z')] }) }), [['World of Warcraft', 'battlenet', 6001, '2026-11-02']]);
    // (two of one name are on two realms; a character still in the world has a logout in the year 2128)
    assert.deepEqual(totals({ [`${ROOT}/DataStore_Characters.lua`]: datastore([['Thrall', 3600, at('2026-10-01T10:00:00Z')], ['Thrall', 7200, at('2026-10-05T10:00:00Z')]]) }), [['World of Warcraft', 'battlenet', 180, '2026-10-05']]);
  });
  test('Altoholic from before May 2024 keeps them another way', () => {
    const old = `DataStore_CharactersDB = {\n\t["profileKeys"] = {\n\t},\n\t["global"] = {\n\t\t["Characters"] = {\n\t\t\t["Default.Azjol-Nerub.Thrall"] = {\n\t\t\t\t["played"] = 7200,\n\t\t\t\t["lastUpdate"] = 1700000000,\n\t\t\t},\n\t\t},\n\t},\n}`;
    assert.deepEqual(totals({ [`${ROOT}/DataStore_Characters.lua`]: old }), [['World of Warcraft', 'battlenet', 120, '2023-11-14']]);
    assert.equal(totals({ [`${ROOT}/DataStore_Characters.lua`]: old, [`${ROOT}/Broker_PlayedTime.lua`]: broker({ Thrall: 7100, Jaina: 600 }) })[0][2], 130);
  });
  test('two add-ons count a character once, and one only the other knows as well', () => {
    const all = { [`${ROOT}/Broker_PlayedTime.lua`]: broker({ Thrall: 3600 }), [`${ROOT}/SavedInstances.lua`]: instances({ 'Thrall - Azjol-Nerub': [3500, at('2026-12-24T10:00:00Z')], 'Jaina - Dalaran': [7200, at('2026-01-01T00:00:00Z')] }) };
    assert.deepEqual(totals(all), [['World of Warcraft', 'battlenet', 180, '2026-12-24']]);
    // (DataStore says no realm: its Thrall is the one already known, its second one is another)
    all[`${ROOT}/DataStore_Characters.lua`] = datastore([['Thrall', 3660, 0], ['Thrall', 600, 0], ['Anduin', 60, 0]]);
    assert.deepEqual([totals(all)[0][2], read(all).notes], [61 + 120 + 10 + 1, ['4 characters were added up as World of Warcraft.']]);
  });
  test('a character who changed faction, and a copy of the folder, are not a second one', () => {
    const moved = broker({ Thrall: 3600 }).replace('\t["factionIcons"]', '\t["Azjol-Nerub"] = { ["Horde"] = { ["Thrall"] = { ["timePlayed"] = 3600 } }, ["Alliance"] = { ["Thrall"] = { ["timePlayed"] = 7200, ["timeUpdated"] = 1700000000 } } },\n\t["factionIcons"]');
    assert.equal(totals({ [`${ROOT}/Broker_PlayedTime.lua`]: moved })[0][2], 120);
    assert.equal(totals({ [`${ROOT}/Broker_PlayedTime.lua`]: broker({ Thrall: 7200 }), [`World of Warcraft/_retail_/WTF old/Account/me#1/SavedVariables/Broker_PlayedTime.lua`]: broker({ Thrall: 3600, Gone: 60 }) })[0][2], 121);
  });
  test('two accounts add up; Classic is a game of its own; a test server is left out', () => {
    const file = 'SavedVariables/Broker_PlayedTime.lua'; const one = broker({ Thrall: 3600 }); const two = broker({ Jaina: 3600 });
    const r = read({ [`_retail_/WTF/Account/A/${file}`]: one, [`_retail_/WTF/Account/B/${file}`]: two, [`_classic_era_/WTF/Account/A/${file}`]: one, [`_classic_/WTF/Account/A/${file}`]: two, [`_ptr_/WTF/Account/A/${file}`]: one, [`_classic_beta_/WTF/Account/A/${file}`]: one });
    assert.deepEqual(r.rows.map((x) => [x.title, x.playtime_minutes]), [['World of Warcraft', 120], ['World of Warcraft Classic', 120]]);
    assert.ok(r.notes.some((n) => /Test servers were left out/.test(n)));
  });
  test('add-on settings copied to a new account folder do not count twice', () => {
    const file = 'SavedVariables/Broker_PlayedTime.lua';
    assert.equal(totals({ [`_retail_/WTF/Account/OLD/${file}`]: broker({ Thrall: 36_000 }), [`_retail_/WTF/Account/1#1/${file}`]: broker({ Thrall: 36_000, Jaina: 3600 }) })[0][2], 660);
    const ds = datastore([['Thrall', 3600, 0]]);
    assert.equal(totals({ '_retail_/WTF/Account/OLD/SavedVariables/DataStore_Characters.lua': ds, '_retail_/WTF/Account/1#1/SavedVariables/DataStore_Characters.lua': ds })[0][2], 60);
  });
  test('DataStore’s other file says the realms, so characters of one name stay apart and copies do not', () => {
    const ids = (...who) => `DataStore_CharacterIDs = {\n\t["Count"] = ${who.length},\n\t["List"] = {\n${who.map((w) => `\t\t"Default.${w}",`).join('\n')}\n\t},\n\t["Set"] = {\n${who.map((w, i) => `\t\t["Default.${w}"] = ${i + 1},`).join('\n')}\n\t},\n}\nDataStore_CharacterGUIDs = {\n\t"Player-1-0A",\n}`;
    const at2 = (dir, hours, ...who) => ({ [`${dir}/DataStore_Characters.lua`]: datastore(who.map((w) => [w.split('.')[1], hours * 3600, 0])), [`${dir}/DataStore.lua`]: ids(...who) });
    const A = '_classic_era_/WTF/Account/A/SavedVariables'; const B = '_anniversary_/WTF/Account/A/SavedVariables';
    assert.equal(totals({ ...at2(A, 300, 'Firemaw.Thrall'), ...at2(B, 100, 'Spineshatter.Thrall') })[0][2], 400 * 60);
    assert.equal(totals({ ...at2(ROOT, 300, 'Area 52.Thrall'), ...at2(ROOT.replace('ME#1', 'OLD'), 290, 'Area 52.Thrall') })[0][2], 300 * 60);
    assert.equal(totals({ ...at2(ROOT, 90, 'Dalaran.Thrall'), [`${ROOT}/Broker_PlayedTime.lua`]: broker({ Thrall: 360_000 }) })[0][2], 190 * 60);
    assert.equal(totals({ ...at2(ROOT, 90, 'Azjol-Nerub.Thrall'), [`${ROOT}/Broker_PlayedTime.lua`]: broker({ Thrall: 360_000 }) })[0][2], 100 * 60);
    assert.equal(appFile(`${ROOT}/DataStore.lua`), true);
    // (one with a time that can't be is said, though another of its name is fine)
    assert.match(read({ [`${ROOT}/SavedInstances.lua`]: instances({ 'X - One': [3600, 0], 'X - Two': [1.7e9, 0] }) }).notes.join(' '), /1 character was left out/);
    assert.throws(() => read(Object.fromEntries(Array.from({ length: 70 }, (_, i) => [`${ROOT}/${i}/SavedInstances.lua`, `A = {${'{},'.repeat(290_000)}}`]))), (e) => e.status === 413);
    assert.equal(totals({ 'AddOns/SavedVariables/SavedInstances.lua': instances({ 'X - One': [3600, 0] }) })[0][2], 60);
  });
  test('a folder chosen inside the game’s own says how it was counted', () => {
    const under = (dir) => read({ [`${dir}WTF/Account/A/SavedVariables/Broker_PlayedTime.lua`]: broker({ Thrall: 3600 }) });
    for (const dir of ['', '_backup_/', 'classic/']) assert.match(under(dir).notes.join(' '), /Counted as the current World of Warcraft. If you play Classic, choose/, dir);
    for (const dir of ['_retail_/', '_classic_/', '_backup_/_retail_/', '_anniversary_/', 'Addons/_retail_/']) assert.deepEqual(under(dir).notes, [], dir);
    assert.deepEqual(['_retail_/', '_classic_/', '_backup_/_classic_era_/', '_anniversary_/'].map((d) => under(d).rows[0].title), ['World of Warcraft', ...Array(3).fill('World of Warcraft Classic')]);
  });
  test('files made to be slow or huge are refused quickly', () => {
    const t = performance.now();
    for (const bad of [`A = ${'1'.repeat(3_000_000)}x`, `SavedInstancesDB = {${'{},'.repeat(3_000_000)}}`, `A = {${'1,'.repeat(3_000_000)}}`]) assert.throws(() => read({ [`${ROOT}/SavedInstances.lua`]: bad }), (e) => [400, 413].includes(e.status) && /^SavedInstances\.lua is/.test(e.message));
    const many = read({ [`${ROOT}/SavedInstances.lua`]: `SavedInstancesDB = { Toons = {${Array.from({ length: 150_000 }, (_, i) => `["P${i} - R"]={PlayedTotal=60},`).join('')}} }` });
    assert.equal(many.rows[0].playtime_minutes, 150_000);
    assert.ok(performance.now() - t < 20_000);
  });
  test('a clock saved as play time is left out and said', () => {
    // (Broker Played Time writes 0 + now - 0 when the game has not answered yet)
    const r = read({ [`${ROOT}/Broker_PlayedTime.lua`]: broker({ Thrall: 3600, Broken: at('2026-12-20T21:00:00Z') }) });
    assert.equal(r.rows[0].playtime_minutes, 60);
    assert.match(r.notes.join(' '), /1 character was left out, because the add-on saved a time that can’t be right/);
    assert.deepEqual(read({ [`${ROOT}/Broker_PlayedTime.lua`]: broker({ Thrall: 1.7e9 }), [`${ROOT}/SavedInstances.lua`]: instances({ 'Thrall - Azjol-Nerub': [3600, 0] }) }).notes, [], 'another add-on knows it');
    assert.equal(read({ [`${ROOT}/Broker_PlayedTime.lua`]: broker({ Thrall: 3600 }, 9e9) }).rows[0].last_played, undefined, 'a day still to come');
  });
  test('only the saved play time is sent from a folder, never the add-on’s code or another file', () => {
    const yes = [`${ROOT}/Broker_PlayedTime.lua`, `${ROOT}/SavedInstances.lua`, 'SavedVariables/DataStore_Characters.lua'];
    const no = ['_retail_/Interface/AddOns/SavedInstances/SavedInstances.lua', `${ROOT}/Details.lua`, `${ROOT}/SavedInstances.lua.bak`, '_retail_/WTF/Config.wtf', '_retail_/WTF/Account/ME#1/cache.md5', 'Broker_PlayedTime.lua/x.txt'];
    assert.deepEqual([yes.map(appFile), no.map(appFile)], [yes.map(() => true), no.map(() => false)]);
    // (a ZIP of everything is sent whole)
    assert.equal(totals({ '_retail_/Interface/AddOns/DataStore_Characters/DataStore_Characters.lua': 'local x = 1', [`${ROOT}/Broker_PlayedTime.lua`]: broker() })[0][2], 7500);
  });
});

describe('importing', () => {
  let app; let base; let db;
  beforeEach(async () => {
    app = createApp({ dbFile: ':memory:', password: '', log: quiet, scheduler: false });
    await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${app.server.address().port}/api/v1`;
    db = app.app.db;
  });
  afterEach(() => app.close());
  const post = async (url, body) => { const r = await fetch(base + url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json() }; };
  const send = (text, name = `${ROOT}/Broker_PlayedTime.lua`) => post('/import/apps', { files: [{ name, text }] });
  const games = () => db.prepare('SELECT g.title, e.platform, e.playtime_min FROM entries e JOIN games g ON g.id = e.game_id ORDER BY g.title').all().map((x) => Object.values(x));

  test('a newer copy adds only what is new, and the same one nothing', async () => {
    const first = await send(broker());
    assert.deepEqual([first.status, first.body.source_app], [200, 'World of Warcraft'], JSON.stringify(first.body));
    await send(broker());
    assert.deepEqual(games(), [['World of Warcraft', 'battlenet', 7500]]);
    await send(broker({ Thrall: 366_000, Jaina: 90_000 }, at('2026-12-22T21:00:00Z')));
    assert.deepEqual(games(), [['World of Warcraft', 'battlenet', 7600]]);
    // (a character deleted since: what you played stays played)
    await send(broker({ Jaina: 90_000 }));
    assert.deepEqual(games(), [['World of Warcraft', 'battlenet', 7600]]);
  });
  test('beside the same game from another launcher’s list, it is one copy', async () => {
    await post('/import', { games: [{ title: 'World of Warcraft', platform: 'battlenet', playtime_minutes: 500 }] });
    await send(broker());
    assert.deepEqual(games(), [['World of Warcraft', 'battlenet', 7500]]);
  });
  test('nothing played, a file cut short and an add-on’s code each say so', async () => {
    const none = await send(broker({}));
    assert.deepEqual([none.status, games()], [none.status, []], JSON.stringify(none.body));
    assert.ok(none.status < 500);
    const cut = await send(broker().slice(0, 300));
    assert.deepEqual([cut.status, /damaged or cut short/.test(JSON.stringify(cut.body))], [400, true]);
  });
});
