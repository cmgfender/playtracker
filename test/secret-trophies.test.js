import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { secretTrophies } from '../src/services/secret-trophies.js';
import { startApp } from './suite/helpers/library-harness.js';

const at = (d, time = '12:00') => new Date(d + 'T' + time + ':00').getTime();
function setup(t) {
  const db = openDb(':memory:');
  t.after(() => db.close());
  for (const [i, name] of ['Aster','Aurora','Ash','Zero','Marble'].entries()) {
    db.prepare('INSERT INTO games(id,title,norm_title,created_at,updated_at) VALUES(?,?,?,1,1)').run(i+1,name,name);
    db.prepare("INSERT INTO entries(id,game_id,title,platform,ext_id,first_seen_at) VALUES(?,?,?,'manual',?,1)").run(i+1,i+1,name,String(i+1));
  }
  const play = (id, day, time = '12:00', minutes = 10, options = {}) => {
    const a = at(day,time), b = a + minutes * 60000;
    const { confidence = 'exact', kind = 'play', start = a, end = b, source = 'manual', basis = null } = options;
    db.prepare(`INSERT INTO sessions(entry_id,kind,source,minutes,window_start,window_end,started_at,ended_at,confidence,basis,created_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(id,kind,source,minutes,start,end,confidence === 'window' ? null : a,confidence === 'window' ? null : b,confidence,basis,b);
  };
  const read = (now = at('2026-12-31','23:59')) => secretTrophies(db,now);
  const found = id => read().found.find(x => x.id === id);
  const beat = (id, day, start = null, done = null) => db.prepare('UPDATE games SET started_on=?,beaten_on=?,completed_on=? WHERE id=?').run(start,day,done,id);
  return {db,play,beat,read,found};
}

test('empty deck has anonymous clues and the local occasion comes first', t => {
  const {read} = setup(t);
  const empty = read(at('2024-02-29'));
  assert.equal(empty.found.length,0);
  assert.equal(empty.hints.length,20);
  assert.equal(empty.hints[0].today,true);
  assert.match(empty.hints[0].clue,/February 29/);
  for (const card of empty.hints) {
    assert.deepEqual(Object.keys(card).sort(),['close','clue','hint','today']);
    assert.ok(card.clue && card.hint);
  }
  assert.equal(read(at('2024-03-01')).hints.filter(x => x.today).length,0);
});

test('use the earliest qualifying day regardless of input order, once per discovery', t => {
  const {play,read,found} = setup(t);
  play(1,'2024-02-29');
  play(1,'2020-02-29');
  play(1,'2020-02-29','12:20');
  play(1,'2022-05-13');
  play(2,'2024-10-31','10:45',10,{confidence:'window'});
  assert.equal(found('leap').day,'2020-02-29');
  assert.equal(found('lucky').day,'2022-05-13');
  assert.equal(found('halloween').games[0].title,'Aurora');
  assert.equal(read().found.length,new Set(read().found.map(x=>x.id)).size);
  assert.equal(read().found.length+read().hints.length,20);
});

test('a sync window can establish a day but cannot earn a clock award', t => {
  const {play,read,found} = setup(t);
  play(1,'2024-02-29','06:05',5,{confidence:'pinned',start:at('2024-02-28')});
  play(2,'2024-02-29','06:15',5,{kind:'estimate'});
  play(3,'2024-02-29','06:25',5,{kind:'baseline'});
  play(4,'2024-02-29','06:35',5,{basis:'gap'});
  play(5,'2024-02-29','06:45',5,{source:'inferred'});
  assert.deepEqual(read().found,[]);
  play(1,'2024-02-29','06:05',5,{confidence:'window'});
  assert.ok(found('leap'));
  assert.equal(found('breakfast'),undefined);
  assert.equal(found('mirror'),undefined);
});

test('ending on midnight is different from playing through it, and future play waits for its end', t => {
  const {play,read,found} = setup(t);
  play(1,'2023-12-31','23:30',30);
  assert.deepEqual(read().found,[]);
  play(1,'2024-12-31','23:45',30);
  const before = read(at('2025-01-01','00:14'));
  assert.ok(!before.found.some(x=>x.id==='year'));
  const after = read(at('2025-01-01','00:15'));
  assert.equal(after.found.find(x=>x.id==='year').day,'2025-01-01');
  assert.equal(found('midnight').since,'2024-12-31');
});

test('timed play must belong to the same game for a morning return and clock coincidence', t => {
  const {play,found} = setup(t);
  play(1,'2024-09-01','06:59');
  play(2,'2024-09-01','20:00');
  play(2,'2024-09-02','06:59');
  assert.ok(found('breakfast'));
  assert.equal(found('split'),undefined);
  assert.equal(found('mirror'),undefined);
  play(1,'2024-09-01','20:00');
  play(1,'2024-09-02','06:59');
  assert.equal(found('split').day,'2024-09-01');
  assert.equal(found('mirror').since,'2024-09-01');
});

test('different copies and repeated play of one game count once and a near miss can become a discovery', t => {
  const {db,play,read,found} = setup(t);
  db.exec("INSERT INTO entries(id,game_id,title,platform,ext_id,first_seen_at) VALUES(6,1,'Aster','steam','6',1)");
  for (const i of [1,1,2,3,4,6]) play(i,'2023-05-04');
  assert.equal(found('sampler'),undefined);
  assert.equal(read().hints.find(card => card.clue.includes('five different games')).close,'2023-05-04');
  assert.deepEqual(found('alphabet').games.map(x=>x.title),['Aster','Zero']);
  assert.deepEqual(found('echo').games.map(x=>x.id),[1,2,3]);
  play(5,'2023-05-04');
  assert.equal(found('sampler').games.length,5);
  db.exec('UPDATE games SET hidden=1 WHERE id=4');
  assert.equal(found('sampler'),undefined);
  assert.equal(JSON.stringify(read()).includes('Zero'),false);
  db.exec('UPDATE games SET hidden=0 WHERE id=4; UPDATE entries SET excluded=1 WHERE id=3');
  assert.equal(found('echo'),undefined);
  assert.equal(found('sampler'),undefined);
  assert.equal(JSON.stringify(read()).includes('Ash'),false);
});

test('anniversaries, consecutive years, Saturdays and weekdays use calendar dates', t => {
  const {play,found} = setup(t);
  for (const d of ['2018-08-02','2020-08-02','2021-08-10']) play(1,d);
  assert.equal(found('return').since,'2018-08-02');
  assert.equal(found('tradition'),undefined);
  play(1,'2022-08-20');
  assert.equal(found('tradition').day,'2022-08-20');
  for (const d of [2,9,9,16]) play(2,'2024-03-'+String(d).padStart(2,'0'));
  assert.equal(found('weekend').day,'2024-03-16');
  for (let i=10; i<=16; i++) play(3,'2024-03-'+i);
  assert.equal(found('weekdays').day,'2024-03-16');
});

test('partial dates, impossible dates and future endings give no invented credits', t => {
  const {beat,read} = setup(t);
  beat(1,'2024-03','2024-03');
  beat(2,'2024','2010');
  beat(3,'2024-02-31','2024-02-31');
  beat(4,'2029-01-01','2012-01-01');
  assert.deepEqual(read().found,[]);
});

test('ending stories use full dates, the first qualifying week and no excluded-only game', t => {
  const {db,beat,found} = setup(t);
  beat(1,'2024-04-01','2024-04-01','2025-04-01');
  beat(2,'2024-04-01','2019-04-01');
  beat(3,'2024-04-08');
  assert.ok(found('double') && found('bookends') && found('journey') && found('encore'));
  assert.equal(found('goodbyes'),undefined);
  beat(3,'2024-04-07');
  assert.equal(found('goodbyes').day,'2024-04-07');
  db.exec('UPDATE entries SET excluded=1 WHERE id=2');
  assert.equal(found('goodbyes'),undefined);
  assert.equal(found('journey'),undefined);
  assert.equal(found('double'),undefined);
});

test('the read route follows manual date-only play and hiding without changing ordinary trophies or hours', async t => {
  const h = await startApp();
  t.after(() => h.close());
  const g = await h.createGame('Quiet Orchard');
  const result = await h.post('/sessions',{game_id:g.id,date:'2024-02-29',minutes:30});
  assert.equal(result.status,200);
  const totals = async () => [(await h.game(g.id)).minutes,(await h.get('/stats/milestones')).data.total];
  const before = await totals();
  const get = async () => (await h.get('/stats/secret-trophies')).data;
  assert.deepEqual((await get()).found.map(x=>x.id),['leap']);
  assert.deepEqual(await totals(),before);
  await h.patch('/games/'+g.id,{hidden:true});
  assert.deepEqual((await get()).found,[]);
  await h.patch('/games/'+g.id,{hidden:false});
  assert.equal((await get()).found[0].games[0].id,g.id);
});
