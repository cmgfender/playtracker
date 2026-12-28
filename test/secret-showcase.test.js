// What the Apple TV gets of the secret trophies: counts, the newest finds and riddles, never an
// answer. The whole room sees it, so hidden games and hidden kinds of information stay away.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './suite/helpers/library-harness.js';
import { collections } from '../src/services/secret-cards.js';
import { expert } from '../src/services/secret-expert.js';
import { secretShowcase } from '../src/services/secret-showcase.js';
import { hiddenKinds } from '../src/services/show.js';

const cards = [...Object.values(collections).flat(), ...expert];
const secrets = async h => (await h.get('/showcase')).data.secret_trophies;

test('the counts, newest finds and riddles agree with the deck, and no answer leaves the server', async t => {
  const h = await startApp();
  t.after(() => h.close());
  const empty = await secrets(h);
  assert.deepEqual([empty.found,empty.total,empty.recent],[0,cards.length,[]]);
  assert.equal(empty.riddles.length,6);
  const g = await h.createGame('Quiet Orchard');
  for (const date of ['2024-02-29','2024-05-04']) await h.post('/sessions',{game_id:g.id,date,minutes:30});
  const s = await secrets(h);
  const deck = (await h.get('/stats/secret-trophies')).data;
  assert.equal(s.found,deck.found.length);
  assert.equal(s.total,cards.length);
  for (const list of [s.themes,s.rarities]) {
    assert.equal(list.reduce((n,x) => n + x.found,0),s.found);
    assert.equal(list.reduce((n,x) => n + x.total,0),s.total);
  }
  assert.ok(s.themes.every((x,i) => !i || s.themes[i-1].found >= x.found));
  assert.deepEqual(s.rarities.map(x => x.name),['common','uncommon','rare','epic','legendary']);
  assert.deepEqual(s.recent.map(x => x.id),deck.found.slice(0,12).map(x => x.id));
  assert.equal(s.recent[0].games[0].title,'Quiet Orchard');
  const found = new Set(deck.found.map(x => x.id)), sent = JSON.stringify([s.riddles,s.themes.map(x => x.riddle)]);
  for (const x of s.themes) {
    assert.equal(x.finds.length,x.found);
    assert.equal(x.riddle.theme,x.name);
  }
  assert.ok(s.themes[0].finds.every(x => x.game_id === g.id && x.title === 'Quiet Orchard'));
  for (const [id,name,,clue] of cards) if (!found.has(id)) {
    assert.ok(!sent.includes(JSON.stringify(clue)),clue);
    assert.ok(!sent.includes(JSON.stringify(name)),name);
  }
  await h.patch('/games/'+g.id,{hidden:true});
  const gone = await secrets(h);
  assert.equal(gone.found,0);
  assert.ok(!JSON.stringify(gone).includes('Quiet Orchard'));
});

test('achievements and streaks turned off take their cards with them', async t => {
  const h = await startApp();
  t.after(() => h.close());
  const g = await h.createGame('Quiet Orchard');
  for (let i=1;i<=7;i++) await h.post('/sessions',{game_id:g.id,date:'2024-05-0'+i,minutes:30});
  const db = h.db, now = Date.now();
  const all = secretShowcase(db,{now});
  assert.ok(all.recent.some(x => x.id === 'unbroken'));
  const some = secretShowcase(db,{now,hide:hiddenKinds('achievements,streaks')});
  assert.ok(!some.recent.some(x => ['unbroken','vHoneymoon'].includes(x.id)));
  assert.ok(!some.themes.some(x => ['Sagas','Unlocks','Crossovers'].includes(x.name)));
  assert.ok(some.riddles.every(x => !['Sagas','Unlocks','Crossovers'].includes(x.theme)));
  assert.equal(some.themes.reduce((n,x) => n + x.total,0),some.total);
  for (const id of ['unbroken','moon','uWeek','uFortnight','vHoneymoon','vTwoLoves','vFortnight','vCenturion']) assert.ok(cards.some(c => c[0] === id),id);
});
