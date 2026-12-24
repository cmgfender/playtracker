// Moving a library with Vestigo's own export: two plays of one start and length are two plays.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { MIN, clock, guardNetwork, restoreNetwork, local, startApp, addGame, assertInvariants } from './suite/helpers/sessions-stats-harness.js';

before(() => { guardNetwork(); clock.install(local(2026, 3, 18, 15, 0)); });
after(() => { clock.uninstall(); restoreNetwork(); });

// Two sessions of one start and length are common: play logged for a day without a time, twice. When one
// was edited since, its entry in the file names the session it came from, and the other looked like an older
// version of that one: it was dropped with its minutes.
test('two sessions of one start and length both come back, also when one was edited', async () => {
  const day = local(2026, 3, 10, 12);
  const plays = {
    'one edited': [[120, 150], [120], [120]], 'the last edited': [[120], [120, 30]], 'both edited': [[120, 40], [120, 30]],
    'another edited': [[120], [120], [60, 45]], 'edited to be alike': [[120], [60, 120]],
  };
  const read = async (x) => {
    const out = {};
    for (const title of Object.keys(plays)) {
      const g = (await x.get(`/games?q=${encodeURIComponent(title)}`)).items.find((i) => i.title === title);
      out[title] = [g.minutes, (await x.get(`/sessions?game_id=${g.id}`)).items.map((s) => s.minutes).sort((a, b) => a - b)];
    }
    return out;
  };
  const [from, to] = [await startApp(), await startApp()];
  try {
    for (const [title, list] of Object.entries(plays)) {
      const g = await addGame(from, title); const ids = [];
      for (const [minutes] of list) ids.push((await from.post('/sessions', { game_id: g, minutes, started_at: day, ended_at: day + minutes * MIN })).id);
      for (const [i, [, now]] of list.entries()) if (now) await from.call('PATCH', `/sessions/${ids[i]}`, { minutes: now });
    }
    const was = await read(from);
    assert.deepEqual(was['one edited'], [390, [120, 120, 150]]);
    const file = await from.get('/export?format=json');
    await to.post('/import', file);
    assert.deepEqual(await read(to), was);
    await to.post('/import', file);
    assert.deepEqual(await read(to), was, 'and once');
    assertInvariants(to);
    // what was deleted there since stays deleted
    const g = (await to.get('/games?q=both')).items[0].id;
    for (const s of (await to.get(`/sessions?game_id=${g}`)).items) await to.call('DELETE', `/sessions/${s.id}`);
    await to.post('/import', file);
    assert.deepEqual((await read(to))['both edited'], [0, []]);
  } finally { from.close(); to.close(); }
});
