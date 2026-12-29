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

const readDeck = async h => (await h.get('/stats/secret-trophies')).data;
const setHidden = async (h, kinds) => assert.equal((await h.put('/settings', { hide_info:kinds })).status, 200);
const total = deck => deck.found.length + deck.hints.length;

test('a hidden streak has the same effect on the TV total before and after it is earned', async t => {
  const h = await startApp();
  t.after(() => h.close());
  const g = await h.createGame('Hillside');
  const hidden = () => secretShowcase(h.db, {hide:hiddenKinds('streaks')});
  const before = hidden();
  for (let n=1; n<=7; n++) await h.post('/sessions', { game_id:g.id, date:'2024-05-0'+n, minutes:30 });
  const after = hidden();
  assert.equal(after.total, before.total);
  assert.ok(before.total < cards.length);
  const all = secretShowcase(h.db);
  assert.equal(all.total,cards.length);
  assert.ok(all.recent.some(x => x.id === 'unbroken'));
  assert.ok(!after.recent.some(x => x.id === 'unbroken'));
});

for (const [kind, ids] of [
  ['streaks', ['unbroken','moon','uWeek','uFortnight','uThirty','vHoneymoon','vTwoLoves','vFortnight','vCenturion','dLadder','dHabit','commuter','headliners','eLetters']],
  ['achievements', ['sagaTeller','insane','uFirst','xFishing']],
  ['devices', ['commuter','sixSystems','upgrade']],
  ['rarity', ['uRare','uRarest','uEveryone','uExtremes','uHardLast']],
]) {
  test('turning off '+kind+' removes locked clues and keeps TV and personal totals in step', async t => {
    const h = await startApp();
    t.after(() => h.close());
    const original = await readDeck(h);
    await setHidden(h, kind);
    const deck = await readDeck(h), tv = await secrets(h);
    for (const id of ids) {
      const hint = cards.find(card => card[0] === id)?.[2];
      assert.ok(hint && original.hints.some(x => x.hint === hint),id);
      assert.ok(!deck.hints.some(x => x.hint === hint),id);
      assert.ok(!JSON.stringify(tv).includes(JSON.stringify(hint)),id);
    }
    assert.equal(tv.total,total(deck));
    assert.equal(tv.found,deck.found.length);
    assert.ok(deck.hints.every(x => !('id' in x) && !('name' in x)));
    assert.ok(deck.hints.some(x => x.theme === 'Calendar'));
    if (kind === 'rarity') assert.ok(deck.hints.some(x => x.theme === 'Unlocks'));
    await setHidden(h,'');
    assert.deepEqual(await readDeck(h),original);
  });
}

test('turning off achievement rarity removes percentages from discoveries and TV notes', async t => {
  const h = await startApp();
  t.after(() => h.close());
  const g = await h.createGame('Hilltop');
  const entry = h.db.prepare('SELECT id FROM entries WHERE game_id=?').get(g.id).id;
  h.db.prepare(`INSERT INTO achievements(entry_id,ach_id,name,unlocked,unlocked_at,rarity,first_seen_at,updated_at)
    VALUES(?,'first','Morning',1,?,0.5,1,1)`).run(entry,new Date(2024,0,1,12).getTime());
  const original = await readDeck(h);
  assert.ok(original.found.some(x => x.id === 'uRarest'));
  await setHidden(h,'rarity');
  const deck = await readDeck(h), tv = await secrets(h);
  assert.ok(deck.found.some(x => x.id === 'uFirst'));
  assert.ok(!deck.found.some(x => x.id === 'uRarest' || x.id === 'uRare'));
  assert.ok(!JSON.stringify(tv).includes('1% of players'));
  assert.equal(tv.found,deck.found.length);
  await setHidden(h,'achievements');
  assert.ok(!(await readDeck(h)).found.some(x => x.theme === 'Unlocks'));
  await setHidden(h,'');
  assert.deepEqual(await readDeck(h),original);
});

test('all sixteen combinations preserve earned cards and match the theme and rarity counts on TV', async t => {
  const h = await startApp();
  t.after(() => h.close());
  const g = await h.createGame('Late Shift');
  for (let n=1; n<=7; n++) await h.post('/sessions', { game_id:g.id, date:'2024-05-0'+n, minutes:30 });
  const original = await readDeck(h);
  assert.ok(original.found.some(x => x.id === 'unbroken'));
  for (let bits=0; bits<16; bits++) {
    const kinds = ['achievements','streaks','devices','rarity'].filter((_,i) => bits & (1 << i));
    await setHidden(h,kinds.join(','));
    const deck = await readDeck(h), tv = await secrets(h);
    assert.equal(tv.total,total(deck));
    assert.equal(tv.found,deck.found.length);
    assert.equal(deck.found.some(x => x.id === 'unbroken'),!kinds.includes('streaks'));
    assert.deepEqual(tv.recent.map(x => x.id),deck.found.slice(0,12).map(x => x.id));
    for (const [rows,field] of [[tv.themes,'theme'],[tv.rarities,'rarity']]) {
      assert.equal(rows.reduce((n,x) => n+x.total,0),tv.total);
      for (const x of rows) {
        assert.equal(x.found,deck.found.filter(card => card[field] === x.name).length);
        assert.equal(x.total-x.found,deck.hints.filter(card => card[field] === x.name).length);
      }
    }
    const hints = new Set(deck.hints.map(x => x.hint));
    for (const r of [...tv.riddles,...tv.themes.map(row => row.riddle).filter(Boolean)]) assert.ok(hints.has(r.hint));
    for (const x of deck.found) assert.ok(original.found.some(y => x.id === y.id));
    if (kinds.includes('achievements')) assert.ok(!tv.themes.some(row => ['Unlocks','Sagas','Crossovers'].includes(row.name)));
    if (kinds.includes('devices')) assert.ok(!tv.themes.some(row => row.name === 'Hardware'));
  }
  await setHidden(h,'notes,ratings');
  assert.deepEqual(await readDeck(h),original);
});
