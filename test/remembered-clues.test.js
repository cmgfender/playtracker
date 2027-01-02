import test from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './suite/helpers/ui-e2e-harness.js';
import { moveMemory } from '../src/services/classics.js';

const send = (method, body) => ({ method, body });
const memoryOf = (app, id) => JSON.parse(app.db.prepare('SELECT meta FROM entries WHERE id = ?').get(id).meta).memory;

test('correcting the console or the year of a remembered play keeps the rest of what you said about it', async (t) => {
  const s = await startApp();
  t.after(() => s.close());
  const api = s.ok;
  const remember = async (row) => (await api('/playthroughs/bulk', send('POST', { remember: true, rows: [{ confirm_separate: [], minutes: 300, ...row }] }))).items[0];
  const tetris = await remember({ title: 'Tetris', platform: 'nes', year: 1992, part: 'late' });
  await api(`/entries/${tetris.playthrough_id}`, send('PATCH', { played_on: 'Game Boy' }));
  assert.deepEqual([memoryOf(s, tetris.playthrough_id).platform, memoryOf(s, tetris.playthrough_id).part], ['gb', 'late']);

  const dragon = await remember({ title: 'Double Dragon', platform: 'nes', year: 1990, until: 1992 });
  await api(`/entries/${dragon.playthrough_id}`, send('PATCH', { played_on: 'Sega Master System' }));
  assert.equal(memoryOf(s, dragon.playthrough_id).until, 1992);

  // the Christmas you got it is all there is to such a play: it was lost altogether
  const gift = await remember({ title: 'Resident Evil 4', platform: 'gamecube', year: 2006, part: 'gift' });
  const early = await s.api(`/entries/${gift.playthrough_id}`, send('PATCH', { played_on: 'Meta Quest' }));
  assert.equal(early.status, 400, 'a Christmas before that release is no gift on it');
  const kong = await remember({ title: 'Donkey Kong', platform: 'nes', year: 1989, part: 'gift' });
  await api(`/entries/${kong.playthrough_id}`, send('PATCH', { played_on: 'Atari 2600' }));
  assert.deepEqual([memoryOf(s, kong.playthrough_id).gift_year, memoryOf(s, kong.playthrough_id).part], [1989, 'gift']);

  // "a different game of that name" holds after its year is corrected
  await api('/games', send('POST', { title: 'Super Mario 64', platform: 'PC' }));
  const mario = await remember({ title: 'Super Mario 64', platform: 'n64', year: 1998, same_game: false });
  assert.equal(memoryOf(s, mario.playthrough_id).apart, true);
  const e = (await api(`/games/${mario.game_id}`)).entries.find((x) => x.id === mario.playthrough_id);
  await api(`/entries/${e.id}/history`, send('PATCH', { memory_year: 1997, expected_year: 1998, expected_game: mario.game_id, expected_entry: e.ext_id, expected_minutes: e.playtime_min, expected_platform: 'n64' }));
  assert.deepEqual([memoryOf(s, e.id).year, memoryOf(s, e.id).apart], [1997, true]);
});

test('a period counted from a launch stays only where the launch is the same', () => {
  const was = { platform: 'gamecube', year: 2005, part: 'launch-3', release_on: '2005-01-11', release_year: 2005 };
  const to = (release_on) => moveMemory(was, { platform: 'ps2', release_on, release_year: 2005 });
  assert.equal(to('2005-01-11').part, 'launch-3');
  assert.equal(to('2005-10-25').part, undefined);
  assert.equal(to(null).year, 2005);
});
