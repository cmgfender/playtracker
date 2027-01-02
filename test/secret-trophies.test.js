import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { secretTrophies } from '../src/services/secret-trophies.js';
import { collections } from '../src/services/secret-cards.js';
import { expert } from '../src/services/secret-expert.js';
import { unlockStories } from '../src/services/secret-unlocks.js';
import { RARITIES, rarity } from '../src/services/secret-rarity.js';
import { startApp } from './suite/helpers/library-harness.js';

const at = (d, time = '12:00') => new Date(d + 'T' + time + ':00').getTime();
function setup(t) {
  const db = openDb(':memory:');
  t.after(() => db.close());
  const add = (id, name) => {
    db.prepare('INSERT INTO games(id,title,norm_title,created_at,updated_at) VALUES(?,?,?,1,1)').run(id,name,name);
    db.prepare("INSERT INTO entries(id,game_id,title,platform,ext_id,first_seen_at) VALUES(?,?,?,'manual',?,1)").run(id,id,name,String(id));
  };
  for (const [i, name] of ['Aster','Aurora','Ash','Zero','Marble'].entries()) add(i+1,name);
  const play = (id, day, time = '12:00', minutes = 10, options = {}) => {
    const a = at(day,time), b = a + minutes * 60000;
    const { confidence = 'exact', kind = 'play', start = a, end = b, source = 'manual', basis = null } = options;
    db.prepare(`INSERT INTO sessions(entry_id,kind,source,minutes,window_start,window_end,started_at,ended_at,confidence,basis,created_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(id,kind,source,minutes,start,end,confidence === 'window' ? null : a,confidence === 'window' ? null : b,confidence,basis,b);
  };
  const read = (now = at('2026-12-31','23:59')) => secretTrophies(db,now);
  const found = id => read().found.find(x => x.id === id);
  const beat = (id, day, start = null, done = null) => db.prepare('UPDATE games SET started_on=?,beaten_on=?,completed_on=? WHERE id=?').run(start,day,done,id);
  return {db,add,play,beat,read,found};
}

test('empty deck has anonymous clues and the local occasion comes first', t => {
  const {read} = setup(t);
  const empty = read(at('2024-02-29'));
  assert.equal(empty.found.length,0);
  assert.equal(empty.hints.length,603);
  assert.equal(empty.hints[0].today,true);
  assert.match(empty.hints[0].clue,/February 29/);
  for (const card of empty.hints) {
    assert.deepEqual(Object.keys(card).sort(),['close','clue','hint','rarity','theme','today']);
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
  assert.equal(read().found.length+read().hints.length,603);
});

test('play still to come counts once it has ended, with nothing written in between; a clock set back takes it away', t => {
  const {db,play,read} = setup(t);
  play(1,'2024-02-29');
  play(2,'2024-10-31','10:45',10);
  play(3,'2024-10-31','20:00',60);
  const games = time => read(at('2024-10-31',time)).found.find(x => x.id === 'halloween')?.games.map(g => g.title) ?? null;
  assert.equal(games('10:50'),null);
  assert.deepEqual(games('10:55'),['Aurora']);
  assert.deepEqual(games('21:30'),['Aurora']);
  assert.equal(games('10:50'),null);
  db.prepare('UPDATE games SET rating=5').run();
  assert.deepEqual(games('21:30'),['Aurora']);
  db.prepare('UPDATE games SET hidden=1 WHERE id=2').run();
  assert.deepEqual(games('21:30'),['Ash']);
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
  assert.deepEqual(read().found.map(x => x.id),['dCinderella']);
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
  assert.deepEqual((await get()).found.map(x=>x.id),['leap','initials']);
  assert.deepEqual(await totals(),before);
  await h.patch('/games/'+g.id,{hidden:true});
  assert.deepEqual((await get()).found,[]);
  await h.patch('/games/'+g.id,{hidden:false});
  assert.equal((await get()).found[0].games[0].id,g.id);
});

// Each example has a final deciding action. Check that the trophy is absent
// before it, appears once, and disappears again when the evidence is hidden.
const january = d => '2024-01-' + String(d).padStart(2,'0');
const session = (d, time, minutes, id = 1) => ({id, day:typeof d === 'number' ? january(d) : d, time, minutes});
const days = (...dates) => dates.map(d => session(d));
const together = (d,...ids) => ids.map(id => session(d, undefined, undefined, id));
const titles = (...names) => names.map((title,i) => ({...session(9,'12:00',10,i+1),title}));
const finish = (day,start,done,id=1) => ({id, finish:true, day, start, done});
const perfect = (done,id=1) => finish(null,null,done,id);
// An achievement, unlocked at a time. Each of a series is on a day of its own.
const pop = (day, time = '12:00', more = {}) => ({ id:1, unlock:true, day, time, ...more });
let turn = 0;
const unlock = (id, title, name, description) => pop('2022-06-' + String(++turn % 28 + 1).padStart(2,'0'), '12:00', { id, title, name, description });
const many = (n, id = 1) => Array.from({length:n}, () => pop('2022-05-04', '12:00', { id }));
const beaten = (...names) => names.map((title,i) => ({ ...finish('2022-03-0'+(i+1),null,null,i+1), title }));
const suits = (title, day, time) => [{ ...session(day, time), title }];
const hunt = (...names) => names.map((title,i) => ({ ...session('2022-04-'+String(i+10),'12:00',10,i+1), title }));
const aged = (release, day, id = 1) => [{ ...session(day,'12:00',10,id), release }];
const on = (day, platform) => ({ ...session(day), platform });
const systems = (day, ...names) => names.map((platform,i) => ({ ...on(day,platform), id:i+1 }));
// The same visit every `step` days, `n` times.
const run = (from, n, step = 1, { id = 1, time = '12:00', minutes = 10 } = {}) => Array.from({length:n}, (_,i) =>
  session(new Date(Date.parse(from) + i * step * 86400000).toISOString().slice(0,10), time, minutes, id));
const monthly = (year, n) => Array.from({length:n}, (_,i) => session(`${year + Math.floor(i / 12)}-${String(i % 12 + 1).padStart(2,'0')}-14`));
const examples = {
  stationBreak:[session('2016-05-17','10:00',22),session('2016-05-17','10:22',38,2)],
  sideB:[15,24,24,15].map((n,i)=>session('2016-05-18',String(10+i)+':00',n,[1,2,2,1][i])),
  partySpell:['Riven','Portal','Gris'].map((title,i)=>({...session('2016-05-19',String(10+i)+':00',20,i+1),title})),
  leap:days('2024-02-29'), lucky:days('2024-09-13'), halloween:days('2024-10-31'),
  pie:days('2024-03-14'), jester:days('2024-04-01'), fourth:days('2024-05-04'),
  slot:days('2024-07-07'), byte:days('2024-09-12'), sticks:days('2024-11-11'),
  gift:days('2024-12-25'), reset:days(1), half:days('2024-06-30'),
  midnight:[session(3,'23:55')], year:[session('2023-12-31','23:55')],
  breakfast:[session(5,'05:00')], split:[session(5,'08:59'),session(5,'20:00')],
  mirror:days(3,6), lunch:[session(3,'11:55')], staircase:[session(3,'12:34')],
  lost:[session(3,'16:04')], wish:[session(3,'11:11')], hour:[session(3,'12:10',60)],
  answer:[session(3,'12:10',42)], curfew:[session(3,'23:49')],
  return:days('2020-03-01','2024-03-01'), tradition:days('2022-01-28','2023-01-05',8),
  weekdays:days(1,2,3,4,5,6,7), weekend:days(6,13,20), both:days(6,7), bridge:days(5,8),
  workweek:days(1,2,3,4,5), alternate:days(1,3,5), standing:days('2023-12-10',10,'2024-02-10'),
  quarters:days(3,'2024-04-01','2024-09-30','2024-10-01'), month:days(1,31),
  turn:days('2023-12-31',1), appointment:days(2,9), rescue:days('2023-01-07',7),
  sampler:together(5,1,2,3,4,5), rematch:[...together(1,1,2), ...together(2,2,1)],
  solo:[session(1),session(2,'12:00',10,2),session(3,'12:00',10,3)],
  tour:[session(5),session(6,'12:00',10,2),session(7,'12:00',10,3)],
  round:['05:59','06:00','12:00','18:00'].map(time=>session(4,time,1)),
  sandwich:[session(1,'09:00'),session(1,'10:00',20,2),session(1,'11:00')],
  relay:[session(1,'09:00'),session(1,'09:15',10,2)],
  crescendo:[session(1,'09:00'),session(1,'10:00',11),session(1,'11:00',12)],
  equal:[session(1,'09:00',15),session(1,'16:00',15,2)],
  rotation:[session(1,'09:00'),session(1,'10:00',10,2),session(1,'11:00',10,3)],
  dawn:[session(1,'08:59'),session(1,'20:00',10,2)],
  reunion:[...together('2020-04-02',1,2),...together('2021-04-02',1,2)],
  alphabet:titles('Arcade','Zero'), echo:titles('Ace','Ant','Ash'), abc:titles('Ace','Bee','Cat'),
  vowels:titles('Island','Ocean','Echo'), punctuation:titles('Who?','Run!'),
  colour:titles('Deep Blue','Red Earth'), count:titles('Thief 3','Portal 2'),
  sequel:titles('Portal 2','Portal'), subtitle:titles('Story','Story: The Return'),
  palindrome:titles('Race Car'), initials:titles('Quiet Orchard'), repeat:titles('Choo Choo'),
  eclipse:titles('Sun Rise','Moon Rise'), thaw:titles('Fire','Ice'), twilight:titles('Night','Day'),
  check:titles('Queen','King'), compass:titles('North','South'), potion:titles('Gold','Silver'),
  knight:titles('Dragon','Knight'), contrast:titles('White','Black'), sandbox:titles('Sea','Sky'),
  balance:titles('Shield','Sword'), void:titles('Light','Dark'), frontier:titles('Space','Earth'),
  bookends:[finish(january(1),january(1))], journey:[finish(january(4),'2019-01-04')],
  double:[finish(january(6)),finish(january(6),null,null,2)],
  goodbyes:[finish(january(2)),finish(january(6),null,null,2),finish(january(8),null,null,3)],
  curtain:[finish(january(2)),finish(null,january(2),null,2)],
  seven:[finish(january(8),january(1))], birthday:[finish(january(2),'2023-01-02')],
  yearbook:[finish('2024-12-10',january(31))], longWeekend:[finish(january(7),january(5))],
  newChapter:[finish(january(31),'2023-12-01')],
  photo:[finish(january(3),january(2)),finish(january(3),january(2),null,2)],
  cliff:[finish(january(7)),finish(january(8),null,null,2)], finale:[finish('2024-02-29')],
  parallel:[finish(january(3),january(2)),finish(january(4),january(2),null,2)],
  encore:[finish(january(5),null,'2025-01-05')], clean:[finish(january(2),null,january(2))],
  hundred:[finish(null,january(1),'2024-04-10')], twoPerfect:[perfect(january(2)),perfect(january(2),2)],
  victory:[perfect(january(8)),session(9)], nextDay:[finish(january(2),null,january(3))],
  hat:[finish(january(2),january(1),january(3))], decade:[finish(null,'2019-12-31','2020-01-01')],
  opening:[perfect(january(1))], catch:[perfect(january(2)),finish(january(2),null,null,2)],
  book:[finish(null,'2024-02-01','2024-02-29')],
  collector:[perfect('2023-12-10'),perfect(january(10),2),perfect('2024-02-10',3)],

  groundhog:days('2024-02-02'), valentine:days('2024-02-14'), plumber:days('2024-03-10'), towel:days('2024-05-25'),
  solstice:days('2024-12-21'), tau:days('2024-06-28'), infinity:days('2024-08-08'), pirate:days('2024-09-19'),
  ten:days('2024-10-10'), eve:days('2024-12-24'), slate:days('2024-07-01'),
  dot:[session(3,'13:00',120)], leet:[session(3,'13:37')], launch:[session(3,'03:21')], witching:[session(3,'03:59')],
  zero:[session(3,'00:00')], nines:[session(3,'21:09')], mondays:[session(8,'08:59')], sunrise:[session(3,'04:59',62)],
  quick:[session(3,'12:10',5)], almost:[session(3,'12:10',59)], century:[session(3,'12:10',100)],
  steps:[session(3,'12:10',123)], slice:[session(3,'12:10',194)], long:[session(3,'12:10',240)],
  metronome:[session(3,'12:00',25),session(4,'17:00',25)],
  fade:[session(1,'09:00',12),session(1,'10:00',11),session(1,'11:00',10)],
  twice:[session(1,'09:00',10),session(1,'10:00',20)],
  bells:[session(1,'12:10',45),session(9,'12:10',15),session(20,'12:10',30)],
  unbroken:days(1,2,3,4,5,6,7), fortnight:days(1,15,29),
  fridayNight:[session(5,'18:00'),session(12,'23:00'),session(19,'20:00')],
  boomerang:days('2023-10-01','2023-10-31','2023-11-30'), flame:days('2019-01-03',3), paper:days('2023-01-03',3),
  magnet:[session(1,'09:00'),session(1,'10:00'),session(1,'11:00')],
  twelve:Array.from({length:12},(_,i) => session(`2022-${String(i+1).padStart(2,'0')}-11`)),
  mixtape:[1,2,3,4,5,6,7].map(i => session(i,'12:00',10,i)),
  crowd:Array.from({length:10},(_,i) => session(i*3+1,'12:00',10,i+1)),
  oldNew:[session('2019-01-03'),...together(3,1,2)], arrivals:together(3,1,2),
  rally:['09:00','10:00','11:00','12:00'].map((time,i) => session(1,time,10,i%2+1)),
  chairs:['09:00','10:00','11:00','12:00'].map((time,i) => session(1,time,10,i+1)),
  devoted:Array.from({length:10},(_,i) => session('2021-09-'+String(i*3+1).padStart(2,'0'))),
  breath:titles('What the Golf Did to All of Us'), brief:titles('Ico'), roman:titles('Final Quest XIV'),
  vintage:titles('Blade 2049: Edge'), twister:titles('Mega Man 11'), missing:titles('Myst'),
  palette:titles('Red Earth','Black','Code Pink'), dominoes:titles('Space Invaders','Dead Space'),
  novel:titles('War','Peace'), karma:titles('Evil','Good'), wanted:titles('Dead','Alive'), continue:titles('Life','Death'),
  trade:titles('Old','New'), season:titles('Winter','Summer'), pets:titles('Cat','Dog'), afterlife:titles('Hell','Heaven'),
  newToy:[finish('2023-12-31','2023-12-25')], firstCredits:[finish(january(1))], survivor:[finish('2024-10-31')],
  thirty:[finish(january(31),january(1))], overtake:[finish(january(3),january(2)),finish(january(4),january(1),null,2)],
  annual:[finish('2022-01-05'),finish(january(5),null,null,2)],
  anyDay:[1,2,3,4,5,6,7].map(i => finish(january(i),null,null,i)),
  dozen:Array.from({length:12},(_,i) => finish(january(i*2+1),null,null,i+1)),
  podium:[perfect(january(2)),perfect('2024-05-02',2),perfect('2024-12-02',3)], wonder:[finish(null,january(4),january(4))],
  wire:[perfect('2023-12-31')], steady:[finish(null,'2023-01-04',january(4))],
  chores:[perfect(january(6)),perfect(january(7),2)], patience:[finish(null,'2019-01-04',january(4))],
  perfectYear:['2024-01-05','2024-04-05','2024-07-05','2024-10-05'].map((d,i) => perfect(d,i+1)),

  thereBack:[1,2,3,2,1].map((id,i) => session(1,`${10+i}:00`,10,id)),
  abcShelf:Array.from({length:26},(_,i) => ({...session('2023-01-'+String(i+1).padStart(2,'0'),'12:00',10,i+1),title:String.fromCharCode(65+i)+'quest'})),
  trilogy:['Saga','Saga II','Saga 3'].map((title,i) => ({...finish(january(i+2),null,null,i+1),title})),
  clockwork:Array.from({length:24},(_,i) => session(i+1,String(i).padStart(2,'0')+':10')),
  golden:[8,13,21,34].map((n,i) => session(1,`${10+i}:00`,n,i%2+1)),
  matchmaker:titles('Sun Fire','Moon','Ice','King','Queen'),
  headliners:[1,2,3,4,5,6,7].map(i => session('2021-03-0'+i,'12:00',10,i)),
  juggler:[finish(null,january(2)),finish(january(5),null,null,2),perfect(january(8),3)],
  chain:[10,20,40].map((n,i) => session(1,`${10+i}:00`,n)),
  moon:Array.from({length:30},(_,i) => session(i+1)),
  mwf:[finish(january(3),january(1),january(5))],
  fiveActs:[1,2,3,4,5].map((id,i) => session(1,`${10+i}:00`,10+i,id)),
  everyDate:Array.from({length:365},(_,i) => session(new Date(Date.UTC(2023,0,1+i)).toISOString().slice(0,10))),
  guard:[session('2023-12-31','23:00'),session(1,'00:59',10,2)],
  straight:[4,2,6,3,5].map((n,i) => ({...session(i*2+1,'12:00',10,i+1),title:'Tale '+n})),
  institution:[2019,2020,2021,2022,2024].map(y => session(y+'-05-06')),
  endings:Array.from({length:12},(_,i) => finish(`2023-${String(i+1).padStart(2,'0')}-10`,null,null,i+1)),
  thirteen:[session('2024-09-13','13:13')],
  epochs:[finish('2022-03-04','2021-03-04','2023-03-05')],
  twins:[finish(january(3),january(2),january(4)),finish(january(3),january(2),january(4),2)],
  lifer:Array.from({length:10},(_,i) => session(`${2012+i}-04-${10+i}`)),

  sevenMinutes:[session(3,'12:10',7)], bakers:[session(3,'12:10',13)], twentyFour:[session(3,'12:10',24)], fullTime:[session(3,'12:10',90)],
  balloons:[session(3,'12:10',99)], fence:[session(3,'12:10',111)], ducks:[session(3,'12:10',222)], kilobyte:[session(3,'12:10',256)],
  shift:[session(3,'09:10',480)], odyssey:[session(3,'09:10',720)],

  // Names and descriptions as Xbox, Steam and PlayStation give them.
  insane:[unlock(1,'Gears of War 3','That’s Just Crazy','Completed all campaign Acts on Insane Difficulty.'), unlock(2,'Gears of War: Ultimate Edition','Commando','Complete all acts on Insane Difficulty'),
    unlock(3,'Gears 5','All Aboard the Crazy Train!','Complete all Acts of the Campaign on Insane')],
  seriously:[unlock(1,'Gears of War 2','Seriously 2.0','Kill 100,000 enemies (any mode)'), unlock(2,'Gears of War 3','Seriously 3.0','You are the ultimate Gear!')],
  fallen:[unlock(1,'Gears of War: Reloaded','For the Fallen','Recovered all 33 COG tags'), unlock(2,'Gears of War 2','Completionist','Recover all 41 collectibles (any difficulty)')],
  reclaimer:[unlock(1,'Halo: The Master Chief Collection','Living Legend','Halo CE: Complete every level of the game on Legendary difficulty.'),
    unlock(1,'Halo: The Master Chief Collection','Gods Must Be Strong','Halo: Reach: Complete every level of the game on Legendary difficulty.'), unlock(2,'Halo Infinite','A True Test of Legends','Completed all main campaign missions on Legendary difficulty.')],
  boneyard:[unlock(1,'Halo 3','Mythic','Claimed Mythic skull.'), unlock(2,'Halo Infinite','Headstrong','Discover your first hidden Skull.'), unlock(3,'Halo 5: Guardians','Gravedigger','Found and claimed a Skull.')],
  tank:[unlock(1,'Halo: Reach','Tank Beats Everything','Finished the 9th mission on Legendary with the Scorpion intact.')],
  oldSoldier:[unlock(1,'Call of Duty 2','Veteran of the Winter War','Finished The Winter War on Veteran difficulty'), unlock(2,'Call of Duty: WaW','Hell on Wheels','Completed ‘Blood and Iron’ on Veteran difficulty.'),
    unlock(3,'Call of Duty 4: Modern Warfare','The Rescue','Complete ‘Blackout’ on Veteran difficulty')],
  horsemen:['First','Second','Third','Fourth'].map(n => unlock(1,'Call of Duty 4: Modern Warfare',`The ${n} Horseman`,'Complete a mission on Veteran difficulty')),
  mileHigh:[unlock(1,'Call of Duty: Modern Warfare Remastered','Mile High Club','Sky dive to safety on Veteran difficulty.')],
  intel:[unlock(1,'Modern Warfare 2','The Road Less Traveled','Collect 22 enemy intel items.'), unlock(2,'Call of Duty: Black Ops','Closer Analysis','Find all the hidden intel.')],
  spectre:[unlock(1,'Mass Effect 2','Insanity','Complete the game on the "Insanity" difficulty level without changing the setting'), unlock(2,'Mass Effect 3','Insanity','Finish the game on Insanity without changing difficulty')],
  heartbreaker:[unlock(1,'Mass Effect','Paramour','Complete romance subplot'), unlock(2,'Dragon Age 2','Romantic','Completed a romance with one of your party members.')],
  knifeFight:[unlock(1,'Resident Evil 5','A Cut Above','Defeat 5 enemies with the Knife.'), unlock(2,'Resident Evil 4','Knife Basics','Parry an enemy with a knife.'), unlock(3,'Resident Evil 7 Biohazard','Things Got Personal','Finish off an enemy with the knife.')],
  cleanHands:[unlock(1,'Dishonored','Clean Hands','Complete the game without killing anyone'), unlock(2,'Deus Ex: Human Revolution','Pacifist','Complete Deus Ex: Human Revolution without anyone dying by your hand.')],
  gnome:[unlock(1,'Half-Life 2: Episode Two','Little Rocket Man','Send the garden gnome into space.'), unlock(2,'Left 4 Dead 2','Guardin’ Gnome','Rescue Gnome Chompski from the Carnival.')],
  cake:[unlock(1,'Portal','Vanilla Crazy Cake','Beat all six Portal advanced maps.'), unlock(2,'Call of Duty: Ghosts','Piece of cake','Storm the common room.')],
  badDreams:[unlock(1,'Alan Wake','Alan, Wake Up','Complete the game on Nightmare difficulty.'), unlock(2,'Alan Wake 2','Nightmare Territory','Pick up a map'), unlock(3,'Resident Evil 5','Night','Complete Lost in Nightmares')],
  shambling:[unlock(1,'Dead Rising 2','Zombie Genocide','Kill many.'), unlock(2,'Plants vs. Zombies','Soil','Plant beside a zombie.'), unlock(3,'State','Clear','Kill ten zombies.')],
  unseen:[unlock(1,'Dishonored 2','Ghostly','Finished an entire mission without being spotted'), unlock(2,'Crysis 2','Stealth Assassin','Re-route the power without being detected'), unlock(3,'Metro','Clean Escape','Escape without being caught once.')],
  unscathed:[unlock(1,'Dead Space 2','Brute Juke','Kill a Brute without taking damage'), unlock(2,'Metro 2033 Redux','Tank','Kill 10 Enemies in a row without taking any damage.'), unlock(3,'Metro: Last Light','Not A Rabbit','Finish the ASHES level without taking a hit.')],
  deathless:[unlock(1,'BioShock 2','Unbreakable','Defended yourself against the Big Sister without dying.'), unlock(2,'Resident Evil 6','Murder Spree','Defeat the BSAA as a creature without dying once.')],
  stopTheClock:[unlock(1,'Left 4 Dead 2','Dash','Complete it in 13 minutes or less.'), unlock(2,'Quest','Hurry','Finish in under 3 hours.'), unlock(3,'Race','Go','Win within 60 seconds.')],
  hardMode:[unlock(1,'Gears of War 3','That’s Just Crazy','Completed all campaign Acts on Insane Difficulty.'), unlock(2,'Resident Evil 5','War Hero','Complete all chapters on Professional.'), unlock(3,'Dead Space 2','Mission Impossible','Complete the game on Zealot setting'),
    unlock(4,'Halo 3','Campaign','Finish the Campaign on Legendary'), unlock(5,'Resident Evil 3','Dominator','Complete the game on "Inferno."')],
  headshots:[1,2,3,4,5].map(i => unlock(i,'Quest '+i,'Aim','Get ten headshots.')),
  chainsaw:[unlock(1,'DOOM','Up Close and Personal','Kill 50 enemies using the Chainsaw'), unlock(2,'Left 4 Dead 2','CHAIN OF COMMAND','Kill 100 Common Infected with the chainsaw.')],
  goodBoy:[unlock(1,'Hades','Pal','Pet the dog.')], plumbing:[unlock(1,'Duke','Relief','Use a toilet.')],
  poultry:[unlock(1,'Fable','Chicken Kicker','Kick one far.'), unlock(2,'Quest','Coop','Catch five chickens.')],
  failure:[unlock(1,'Portal','Oops','You died by falling.'), unlock(2,'Quest','Ouch','Die ten times.')],
  detective:['Asylum','City','Knight'].map((n,i) => unlock(i+1,'Batman: Arkham '+n,'Night '+i,'Glide.')),
  ancestors:['II','III','Unity','Origins','Mirage'].map((n,i) => unlock(i+1,'Assassin’s Creed '+n,'Leap '+i,'Jump.')),
  petrol:[unlock(1,'Forza Motorsport 7','Grid','Race.'), unlock(2,'Forza Horizon 5','Welcome','Arrive.')],
  wastes:['3','4',': New Vegas'].map((n,i) => unlock(i+1,'Fallout'+(n.length > 1 ? n : ' '+n),'Step '+i,'Walk.')),
  lighthouse:[unlock(1,'BioShock Remastered','Row','Arrive.'), unlock(2,'BioShock Infinite','Fly','Arrive.')],
  grandparents:[unlock(1,'DOOM Eternal','Rip','Tear.'), unlock(2,'Wolfenstein: The New Order','Wake','Up.')],
  rings:[unlock(1,'SONIC THE HEDGEHOG 4','Ring Collector','Collect many.'), unlock(2,'Sonic Generations','Gold','Collect 200 rings.')],
  scrolls:[unlock(1,'The Elder Scrolls IV: Oblivion Remastered','Out','Escape.'), unlock(2,'The Elder Scrolls V: Skyrim Special Edition','Unbound','Escape.')],
  finishFight:beaten('Halo 3','Halo: Combat Evolved Anniversary','Halo 2'), triforce:beaten('The Legend of Zelda','Zelda II','The Legend of Zelda: Majora’s Mask'),
  notFinal:beaten('Final Fantasy VII','Final Fantasy X','FINAL FANTASY XVI'), cardboard:beaten('Metal Gear Solid','Metal Gear Solid 2','Metal Gear Rising'),
  bonfires:beaten('DARK SOULS™: REMASTERED','Bloodborne','ELDEN RING'), fortune:beaten('Uncharted 2','Uncharted 3','Uncharted 4'),
  wakeUp:beaten('Alan Wake Remastered','Alan Wake 2'), witcher:beaten('The Witcher: Enhanced Edition','The Witcher 3: Wild Hunt','The Witcher 2: Assassins of Kings'),
  redeemed:beaten('Red Dead Redemption 2','Red Dead Redemption'),

  uFirst:[pop('2022-01-01')], uGift:[pop('2022-12-25')], uMask:[pop('2022-10-31')], uLeap:[pop('2020-02-29')], uUnlucky:[pop('2022-05-13')],
  uOwl:[pop('2022-05-04','03:59')], uZero:[pop('2022-05-04','00:00')], uEleven:[pop('2022-05-04','23:11')],
  uVolley:['12:00','12:01','12:01'].map(t => pop('2022-05-04',t)), uTen:many(10), uStorm:many(25),
  uRare:[pop('2022-05-04','12:00',{rarity:5})], uRarest:[pop('2022-05-04','12:00',{rarity:.4})], uEveryone:[pop('2022-05-04','12:00',{rarity:90})],
  uExtremes:[pop('2022-05-04','12:00',{rarity:75}),pop('2022-05-04','13:00',{rarity:10,id:2})],
  uThree:[1,2,3].map(id => pop('2022-05-04','12:00',{id})), uWeek:Array.from({length:7},(_,i) => pop('2022-05-0'+(i+1))),
  uFortnight:Array.from({length:14},(_,i) => pop('2022-05-'+(i+10))), uDates:['2019','2021','2022'].map(y => pop(y+'-05-04')),
  uHours:Array.from({length:24},(_,i) => pop('2022-05-04',String(i).padStart(2,'0')+':30')), uReturn:[pop('2017-05-04'),pop('2022-05-04')], uDecade:[pop('2012-05-04'),pop('2022-05-04')],
  uNamesake:[1,2].map(id => pop('2022-05-04','12:00',{id,name:'Collector'})), uCliche:[1,2,3,4].map(id => pop('2022-05-04','12:00',{id,name:'Treasure Hunter'})),
  uTitleDrop:[pop('2022-05-04','12:00',{title:'Moonrise™',name:'Moonrise'})],
  uCrossover:[{...session('2022-05-03'),id:2,title:'Lone Harbour'},pop('2022-05-04','12:00',{name:'Lone Harbour'})],
  uShout:['Go!','Run!','Hide!'].map(name => pop('2022-05-04','12:00',{name})), uAsk:[pop('2022-05-04','12:00',{name:'Any Questions?'})],
  uLongName:[pop('2022-05-04','12:00',{name:'Give a Name to Any One of These Things'})], uShortName:[pop('2022-05-04','12:00',{name:'Ow!'})], uNumbers:[pop('2022-05-04','12:00',{name:'1,000'})],
  uLetters:Array.from({length:26},(_,i) => pop('2022-05-04','12:00',{name:String.fromCharCode(65+i)+'bcd'})),
  uPlatinum:[pop('2022-05-04','12:00',{grade:'platinum'})], uMetals:['gold','bronze','silver'].map((grade,i) => pop('2022-05-04','12:00',{grade,id:i+1})),
  uNothing:[pop('2022-05-04','12:00',{platform:'xbox',points:0})], uHundred:[pop('2022-05-04','12:00',{platform:'xbox',points:100})], uOdd:[pop('2022-05-04','12:00',{platform:'xbox',points:13})],
  uPayday:[1,2,3,4,5].map(() => pop('2022-05-04','12:00',{platform:'xbox',points:100})),
  uTenK:Array.from({length:10},(_,i) => pop('2022-05-1'+i,'12:00',{platform:'xbox',points:1000})), uThousand:many(1000),
  uPlatforms:[pop('2022-05-04','12:00',{platform:'xbox'}),pop('2022-05-04','12:00',{platform:'steam',id:2})],
  uSpotless:many(10), uSlow:[pop('2015-05-04'),...many(9)], uHardLast:many(10).map((x,i) => ({...x,rarity:50-i})),
  uTwoLists:[...many(10),...many(10,2)],

  nightShift:suits('Night City',4,'22:00'), darkHours:suits('Dark Water',4,'00:30'), batSignal:suits('LEGO Batman',4,'21:00'), firstLight:suits('Until Dawn',4,'07:59'), goldenHour:suits('Dusk',4,'17:00'),
  graveyard:suits('Dead Cells','2022-10-31'), snowDay:suits('Snow Runner','2022-12-03'), heatwave:suits('Fire Watch','2022-07-03'), blackFriday:suits('Black Mesa',5), moonday:suits('To the Moon',8), sunday:suits('Sun Haven',7),
  candlelight:suits('Heart Machine','2022-02-14'), armistice:suits('God of War','2022-11-11'), fireworks:suits('Liberty City','2022-07-04'), clover:suits('Lucky Tale','2022-03-17'), farAway:suits('STAR WARS™ Outlaws','2022-05-04'),
  smallStep:suits('Dead Space','2022-07-20'), shiver:suits('Sea of Thieves','2022-09-19'), curtainCall:suits('The Last Guardian','2022-12-31'), fromTheTop:suits('New Horizons','2022-01-01'),
  catDay:suits('Cat Quest','2022-08-08'), dogDay:suits('Sleeping Dogs','2022-08-26'), earthDay:suits('EarthBound: Earth','2022-04-22'), thirteenth:suits('The Evil Within','2022-05-13'), borrowed:suits('Chrono Trigger','2020-02-29'),
  rightNumber:suits('Portal 2',2), saysSo:[{...session(9,'12:10',4),title:'Left 4 Dead'}], onTheHour:suits('Left 4 Dead',9,'16:59'), currentYear:suits('FIFA 2022','2022-05-04'), fromThePast:suits('Pinball 1997','2022-05-04'),

  zoo:hunt('Cat','Dogs','Wolf','Lion','Shark'), elements:hunt('Wind','Earth','Fire','Water'), spectrum:hunt('Red','Orange','Yellow','Green','Blue','Purple'), menu:hunt('Pizza','Cake','Tea'),
  family:hunt('Brothers','Mother','Baby'), court:hunt('King','Prince','Princess','Knights'), allPoints:hunt('East','West','North','South'), anatomy:hunt('Hand','Heart','Eyes','Blood'),
  metals:hunt('Gold','Iron','Steel','Bronze'), timepiece:hunt('Minute','Hour','Days'), seasons:hunt('Spring','Fall','Summer','Winter'), planets:hunt('Mars','Venus','Pluto'), forecast:hunt('Storm','Snow','Rain'),
  careers:hunt('Doctor','Hunter','Pilot','Farming'), jewels:hunt('Ruby','Pearl','Crystal'), garage:hunt('Kart','Truck','Bus'), property:hunt('House','Castle','Hotel','Tower'), armoury:hunt('Sword','Axe','Gun'),
  undead:hunt('Zombies','Vampire','Ghost'), pantheon:hunt('Hades','Thor'), feelings:hunt('Love','Fear','Rage'), bandCamp:hunt('Rock','Band','Guitar'), sportsDay:hunt('Golf','Tennis','Hockey'), pronouns:hunt('I','You','They'),
  highStraight:hunt('Tale VII','Tale 8','Tale 10','Tale 9'),

  launchDay:aged('2022-05-04','2022-05-04'), dayAfter:aged('2022-05-03','2022-05-04'), launchWeek:aged('2022-05-01','2022-05-07'), early:aged('2022-05-05','2022-05-04'), cakeDay:aged('2020-05-04','2022-05-04'),
  tenCandles:aged('2012-05-04','2022-05-04'), quarterCentury:aged('1997-05-04','2022-05-04'), vintage10:aged('2012-05-04','2022-05-05'), vintage20:aged('2002-05-04','2022-05-05'), vintage30:aged('1992-05-04','2022-05-05'),
  eighties:aged('1985-05-04','2022-05-05'), nineties:aged('1995-05-04','2022-05-05'),
  threeDecades:['1995-02-03','2005-02-03','2015-02-03'].map((d,i) => aged(d,'2022-05-05',i+1)[0]), fiveDecades:['1985-02-03','1995-02-03','2005-02-03','2015-02-03','2021-02-03'].map((d,i) => aged(d,'2022-05-0'+(i+1),i+1)[0]),
  oldAndNew:[...aged('2022-02-03','2022-05-05'),...aged('2001-02-03','2022-05-05',2)], sameBirthday:[...aged('2015-05-19','2022-05-05'),...aged('2015-05-19','2022-05-08',2)],
  firstWeekFinish:[{...finish('2022-05-10','2022-05-04'),release:'2022-05-04'}], lateFinish:[{...finish('2022-05-10'),release:'1999-05-04'}],
  birthdayFinish:[{...finish('2022-05-10'),release:'2019-05-10'}], birthdayPerfect:[{...perfect('2022-05-10'),release:'2019-05-10'}],

  twoSystems:systems('2022-05-04','ps4','steam'), threeSystems:systems('2022-05-04','ps4','steam','wii'), peaceTreaty:[...systems('2022-05-04','ps4'),...systems('2022-05-10','switch','xone').map((x,i) => ({...x,id:i+2}))],
  nineties16:systems('2022-05-04','snes','genesis'), bigSmall:systems('2022-05-04','gba','ps2'), commuter:[1,2,3,4,5].map(i => on('2022-05-0'+i,'vita')), dusty:[on('2020-05-04','ps3'),on('2022-05-04','ps3')],
  attic:[on('2015-05-04','ps3'),on('2022-05-04','ps3')], twentyYears:[on('2022-05-04','ps2')], cartridge:[on('2022-05-04','nes')], wirelessless:[on('2022-05-04','n64')], upgrade:systems('2022-05-04','ps5','ps4'),
  secondHome:[on('2022-05-04','ps4'),{...on('2022-05-05','switch'),second:true}], newMachine:[on('2021-01-04','ps5')],
  sixSystems:['ps4','switch','steam','wii','ps2','xone'].map((p,i) => ({...on('2022-05-0'+(i+1),p),id:i+1})),

  xFishing:['Hook','Line','Sinker'].map((n,i) => unlock(i+1,'Shore '+i,n,'Go fishing for an hour.')), xDance:[unlock(1,'Disco','Moves','Win a dance.'),unlock(2,'Ballroom','Dancing Queen','Arrive.')],
  xSecret:[1,2,3,4,5].map(i => unlock(i,'Vault '+i,'Shh','Find a secret.')), xJump:[1,2,3].map(i => unlock(i,'Ledge '+i,'Hop','Jump far.')), xBoss:[1,2,3].map(i => unlock(i,'Throne '+i,'Over','Defeat the final boss.')),
  xPrologue:[1,2,3,4,5].map(i => unlock(i,'School '+i,'Basics','Complete the tutorial.')), xHoover:Array.from({length:10},(_,i) => unlock(i+1,'Attic '+i,'Tidy','Collect all the feathers.')),
  xRanked:[unlock(1,'Arena','a','Win an online match.'),unlock(2,'Pitch','b','Play ten ranked games and win one.'),unlock(3,'Track','c','Earn a multiplayer victory.')],
  xTogether:[unlock(1,'Duo','a','Finish a level in co-op.'),unlock(2,'Pair','b','Play cooperatively.'),unlock(3,'Couple','c','Start a coop game.')],
  xRound:[unlock(1,'Tavern','a','Drink ten beers.'),unlock(2,'Harbour','Drunk','Fall over.')], xChef:[unlock(1,'Stove','a','Cook something.'),unlock(2,'Pan','b','Eat a meal.'),unlock(3,'Pot','c','Learn every recipe.')],
  xCatsDogs:[unlock(1,'Alley','a','Follow the cat.'),unlock(2,'Yard','b','Feed the dogs.')], xUpDown:[unlock(1,'Stairs','Stairway to Heaven','Climb.'),unlock(2,'Cellar','b','Go to hell.')],
  xSins:['Pride','Envy','Pure Wrath'].map((n,i) => unlock(i+1,'Sin '+i,n,'Arrive.')), xTheEnd:[unlock(1,'Tale','The End','Finish it.')], xPacifist:[1,2].map(i => unlock(i,'Peace '+i,'Pacifist','Hurt nobody.')),
  xAgain:[unlock(1,'Loop','a','Finish New Game+.'),unlock(2,'Circle','b','Start New Game Plus.')], xNoTakeBacks:[unlock(1,'Fragile','a','Finish with permadeath on.'),unlock(2,'Brittle','b','Win an Ironman campaign.')],
  xValve:[unlock(1,'Half-Life 2','a','Go.'),unlock(2,'Portal 2','b','Go.'),unlock(3,'Left 4 Dead','c','Go.')], xStillAlive:beaten('Portal','Portal 2'),

  mStars:hunt('Star','Moon','Comet','Galaxies'), mWater:hunt('Ocean','River','Island','Reef'), mParty:hunt('Paladin','Wizard','Rogue','Bard'), mChess:hunt('King','Queen','Castle','Pawn'), mPoker:hunt('Aces','Queen','Joker'),
  mGreek:hunt('Alpha','Omega','Sigma'), mShapes:hunt('Circle','Square','Cube'), mPhoto:hunt('Black','White','Silver'), mWeek:hunt('Monday','Friday'), mMonths:hunt('May','October'), mWrongWay:hunt('Left','Right','Down'),
  mCrime:hunt('Crime','Murder','Heist','Police'), mArmy:hunt('Army','War','Duty','Siege'), mSizes:hunt('Big','Tiny','Mega','Tall'), mGarden:hunt('Tree','Rose','Mushrooms'), mMythic:hunt('Dragon','Unicorn'),
  mSchool:hunt('School','Homework'), mCount:hunt('One','Three','Seven'), mTenses:hunt('Yesterday','Today','Tomorrow'), mFire:hunt('Flames','Ash','Smoke'),

  sdMirror:days('2010-01-02'), sdRoot:days('2009-03-03'), sdTimes:days('2010-02-05'), sdPlus:days('2010-04-06'), sdFifth:days('2010-01-29'), sdPrime:days('2011-03-05'), sdHundred:days('2010-04-10'),
  sdMiddle:days('2010-07-02'), sdMole:days('2010-10-23'), sdRabbits:days('2010-11-23'), sdNatural:days('2010-02-07'), sdClose:days('2010-07-22'),
  sdDoubles:Array.from({length:12},(_,i) => session(`20${10+i}-${String(i+1).padStart(2,'0')}-${String(i+1).padStart(2,'0')}`)),
  sdHedgehog:suits('Sonic Mania','2010-06-23'), sdPellet:suits('PAC-MAN 256','2010-05-22'), sdPocket:suits('Pokémon Snap','2010-02-27'), sdLegend:suits('The Legend of Zelda','2010-02-21'),
  sdWorldOne:suits('Dr. Mario','2010-09-13'), sdBlocks:suits('Tetris Effect','2010-06-06'), sdNormandy:suits('Mass Effect 3','2010-11-07'),

  dFirstFoot:[session('2010-01-01','00:30')], dPalindrome:[session('2010-03-02','12:21',70)], dEcho:[session('2010-03-03','13:45',145)], dLetters:[{...session('2010-03-04','12:00',7),title:'The Lamp'}],
  dQuarters:[session('2010-03-05','12:15',90)], dPrimeTime:[session('2010-03-06','20:00')], dCinderella:[session('2010-03-07','23:20',40)], dSchool:[session('2010-01-08','17:00',300)], dScaries:[session('2010-01-10','22:30',160)],
  dDesk:[session('2010-01-11','12:10',50)], dBeast:[session('2010-03-08','18:06',66)], dDate:[session('2010-03-23','12:10',23)],
  dThreeClocks:[1,2,3].map(i => session('2010-02-1'+i,'12:07',10,i)), dLadder:[10,11,20,21,30].map((n,i) => session('2006-08-0'+(i+1),'12:00',n)),
  dRevolving:Array.from({length:10},(_,i) => session('2006-08-10',`${10+i}:05`)), dMeals:['07:00','13:59','18:00'].map(t => session('2006-08-12',t)), dStranger:[session('2010-03-09','02:00')],
  dSixty:Array.from({length:60},(_,i) => session(i % 28 + 1,`${10 + Math.floor(i / 28)}:${String(i).padStart(2,'0')}`)), dTape:run('2010-04-01',60).map((x,i) => ({...x,minutes:i+1})),
  dHabit:['21:00','21:05','20:58','21:08','21:02'].map((t,i) => session('2006-09-0'+(i+1),t)),

  vTen:run('2009-01-01',10,3), vFifty:run('2009-01-01',50,3), vHundred:run('2009-01-01',100,3), vYear:run('2009-01-01',365,2), vHoneymoon:run('2009-02-01',5), vHeadFirst:run('2009-03-01',10,11,{minutes:600,time:'10:00'}),
  vWeekend:run('2010-01-16',2,1,{minutes:300}), vDayWeek:run('2009-05-04',6,1,{minutes:240}), vFortnight:run('2009-06-01',14), vCenturion:run('2009-06-01',100), vSundays:run('2010-01-03',10,7),
  vHalfYear:monthly(2009,6), vTwoYears:monthly(2009,24), vForty:run('2010-01-04',40,7), vTwoLoves:[...run('2009-07-01',7),...run('2009-07-05',7,1,{id:2})],
  vPair:run('2009-08-01',10,2).flatMap(x => [x,{...x,id:2}]), vTrio:run('2009-09-01',5,2).flatMap(x => [x,{...x,id:2},{...x,id:3}]), vOnOff:days('2005-05-04','2007-06-04','2008-07-04','2009-08-04'),
  vAnniversary:days('2005-05-14','2007-05-14','2008-05-14','2009-05-14'), vRegulars:[1,2,3,4,5].flatMap(id => run(`2009-0${id+3}-02`,10,2,{id})),
  gamers:days('2024-07-08'), leftovers:days('2024-12-26'), forth:days('2024-03-04'), southpaw:days('2024-08-13'),
  kFives:[session(3,'17:55')], kAdvert:[session(3,'22:10')], kOff:[session(3,'17:00')],
  kMph:[session(3,'12:10',88)], kSpots:[session(3,'12:10',101)], kDarts:[session(3,'12:10',180)], kYear:[session(3,'12:10',365)],
  meridian:titles('East','West'), shoes:titles('Left','Right'), siblings:titles('Brother','Sister'), firstLast:titles('First','Last'), lostFound:titles('Lost','Found'),
  bigLittle:titles('Big','Little'), heartSoul:titles('Heart','Soul'), shoulders:titles('Angel','Demon'), spacetime:titles('Time','Space'), predator:titles('Hunter','Prey'),
  cTriple:[1,2,3].map(id => finish('2022-03-05',null,null,id)), cRun:[5,6,7].map((d,i) => finish('2022-03-0'+d,null,null,i+1)), cThousand:[finish('2022-09-27','2020-01-01')],
  pWeek:[1,4,7].map((d,i) => perfect('2022-03-0'+d,i+1)), pSprint:[finish(null,'2022-03-01','2022-03-07')],

  gVaults:['Borderlands','Borderlands 2','Borderlands 3'].map((n,i) => unlock(i+1,n,'Bang '+i,'Shoot.')), gTombs:['Tomb Raider','Shadow of the Tomb Raider','Lara Croft GO'].map((n,i) => unlock(i+1,n,'Dig '+i,'Climb.')),
  gBarcode:['HITMAN™','HITMAN™ 2','Hitman: Absolution'].map((n,i) => unlock(i+1,n,'Tie '+i,'Wait.')), gBricks:['LEGO Batman','LEGO City Undercover','LEGO Jurassic World','LEGO Star Wars'].map((n,i) => unlock(i+1,n,'Brick '+i,'Build.')),
  gMadness:['Far Cry 3','Far Cry 4','Far Cry Primal'].map((n,i) => unlock(i+1,n,'Tower '+i,'Climb.')), gMascots:[unlock(1,'Spyro Reignited Trilogy','Glide','Fly.'), unlock(2,'Crash Bandicoot 4: It’s About Time','Spin','Turn.')],
  gWhole:[unlock(1,'Dead Space','Cut','Walk.'), unlock(2,'Dead Space™ 2','Cut','Walk.')],
  gHerbs:beaten('Resident Evil 2','Resident Evil 4','Resident Evil Village'), gCastle:beaten('Super Mario Bros.','Super Mario 64','Paper Mario'), gBadges:beaten('Pokémon Red','Pokémon Gold','Pokémon Legends: Arceus'),
  gKaraoke:beaten('Yakuza 0','Yakuza Kiwami','Like a Dragon: Ishin!'), gMasks:beaten('Persona 4 Golden','Persona 5 Royal'), gBoy:beaten('God of War','God of War Ragnarök'),
  gEndure:beaten('The Last of Us Remastered','The Last of Us Part II'),

  uFive:[1,2,3,4,5].map(id => pop('2022-05-04','12:00',{id})), uDownpour:many(50),
  uThirty:Array.from({length:30},(_,i) => pop('2022-0'+(i < 15 ? 4 : 5)+'-'+String(i < 15 ? i+16 : i-14).padStart(2,'0'))),
  uTenYears:Array.from({length:10},(_,i) => pop(2012+i+'-05-'+(10+i))), uMirror:[pop('2022-05-04','12:00',{name:'Taco cat!'})],

  teaTime:suits('Coffee Talk',4,'16:59'), rushHour:suits('Crazy Taxi',4,'07:00'), lateLaugh:suits('Little Nightmares',4,'22:00'), shinobi:suits('Mark of the Ninja','2022-12-05'), beeDay:suits('Bee Simulator','2022-05-20'),
  treesDay:suits('The Forest','2022-03-21'), highTide:suits('Dave the Diver: Deep Sea','2022-06-08'), animalDay:suits('Animal Crossing','2022-10-04'), remember:suits('Fire Emblem','2022-11-05'), bookDay:suits('A Plague Tale','2022-04-23'),

  xExplode:[1,2,3,4,5].map(i => unlock(i,'Quarry '+i,'Boom','Cause an explosion.')), xCasino:[unlock(1,'Saloon','a','Win a hand of poker.'),unlock(2,'Strip','b','Leave the casino.')],
  xCamera:[unlock(1,'Reef','a','Take a photo.'),unlock(2,'Alps','Selfie','Smile.'),unlock(3,'Dunes','c','Find a camera.')], xSheep:[unlock(1,'Hill','a','Shear a sheep.'),unlock(2,'Cliff','b','Ride a goat.')],
  xDragons:[1,2,3].map(i => unlock(i,'Cave '+i,'Scales','Slay a dragon.')), xTreasure:[1,2,3].map(i => unlock(i,'Cove '+i,'Shiny','Dig up treasure.')),
  xMusic:[unlock(1,'Stage','a','Play the guitar.'),unlock(2,'Choir','b','Sing.'),unlock(3,'Hall','c','Hear every song.')], xHats:[1,2].map(i => unlock(i,'Shop '+i,'Fancy','Wear a hat.')),
  xWedding:[unlock(1,'Chapel','a','Get married.'),unlock(2,'Garden','First Kiss','Lean in.')], xMoney:[1,2,3,4,5].map(i => unlock(i,'Bank '+i,'Rich','Earn 500 coins.')),
  xMulti:[unlock(1,'Arena','a','Get a double kill.'),unlock(2,'Ring','Multikill','Be quick.'),unlock(3,'Dome','c','Score a triple-kill.')], xMaxed:[unlock(1,'Realm','a','Reach level 50.'),unlock(2,'Keep','b','Reach the maximum level.')],
  xRobots:[1,2,3].map(i => unlock(i,'Factory '+i,'Clank','Build a robot.')), xAliens:[1,2,3].map(i => unlock(i,'Crater '+i,'Visitors','Meet the aliens.')),

  mMagic:hunt('Magic','Potion','Cards'), mToybox:hunt('LEGO','Puppet','Robots'), mSpeed:hunt('Speed','Turbo','Racing'), mCold:hunt('Snow','Frozen','Arctic'), mMaterials:hunt('Paper','Stone','Glass'),
  mSenses:hunt('Echo','Touch','Eyes'), mTruth:hunt('Lies','Secret'), mRoads:hunt('Road','Journey','Bridge','Trail'), mFarm:hunt('Farm','Horse','Harvest'), mRuins:hunt('Tomb','Temple','Relics'),

  sdExtra:days('2008-12-31'), sdKeyboard:days('2010-01-20'), sdThirteen:days('2010-01-09'), sdLastFriday:days('2010-01-29'), sdHobbit:suits('The Lord of the Rings Online','2010-09-22'), sdLara:suits('Rise of the Tomb Raider','2010-02-14'),
  sdRing:suits('Halo 3','2010-11-15'), sdPuffball:suits('Kirby’s Dream Land','2010-04-27'), sdBounty:suits('Super Metroid','2010-08-06'), sdShotgun:suits('DOOM Eternal','2010-12-10'),

  dYear:[session('2010-03-10','20:10')], dStamp:[session('2010-03-14','15:14')], dTwin:[session('2010-03-11','14:14')], dWrong:[session('2010-03-12','12:10',1)],
  vJob:run('2009-01-01',200), vFiveHundred:run('2009-01-01',50,3,{minutes:600,time:'10:00'}), vInner:[1,2,3].flatMap(id => run('2008-0'+id+'-01',50,2,{id})),
  eLetters:['Mario','Nioh','Okami','Portal','Quake'].map((title,i) => ({...session('2010-05-0'+(i+1),'12:00',10,i+1),title})),
  eCountdown:[['10:00',50],['11:00',40],['12:00',30],['13:00',20],['14:00',10]].map(([t,n]) => session('2007-11-10',t,n)),
  eRibbons:Array.from({length:6},(_,i) => perfect(i < 2 ? `2021-1${i+1}-0${i+3}` : `2022-0${i-1}-0${i+3}`,i+1)),
};
// These count the other cards, so they have tests of their own.
const aboutTheDeck = ['keyring','rabbits','quarter','halfway','threeQuarters','fiftyLeft','gems','commons','constellation','sagaTeller','almanac','hatTrick','longMemory','skeleton'];

function record(h, action) {
  if (!h.db.prepare('SELECT 1 FROM games WHERE id=?').get(action.id)) h.add(action.id,'Quest');
  const {id, day, title, time, minutes, start, done} = action;
  if (title) h.db.prepare('UPDATE games SET title=? WHERE id=?').run(title,id);
  const { platform, release, second } = action;
  // A second copy, on another system, is an entry of its own.
  const copy = second ? id + 5000 : id;
  if (second) h.db.prepare("INSERT INTO entries(id,game_id,title,platform,ext_id,first_seen_at) VALUES(?,?,'Quest',?,?,1)").run(copy,id,platform,String(copy));
  if (platform) h.db.prepare('UPDATE entries SET platform=? WHERE id=?').run(platform,copy);
  if (release) h.db.prepare("INSERT INTO game_meta(game_id,igdb_id,matched_by,release_date,fetched_at) VALUES(?,?,'manual',?,1)").run(id,id,Date.parse(release));
  if (action.unlock) h.db.prepare(`INSERT INTO achievements(entry_id,ach_id,name,description,unlocked,unlocked_at,rarity,points,grade,first_seen_at,updated_at)
    VALUES(?,(SELECT count(*) FROM achievements),?,?,1,?,?,?,?,1,1)`).run(id,action.name ?? 'Milestone',action.description ?? null,at(day,time),action.rarity ?? null,action.points ?? null,action.grade ?? null);
  else if (action.finish) h.beat(id,day,start,done);
  else h.play(copy,day,time,minutes);
}

for (const [key, steps] of Object.entries(examples)) {
  test('discovery and reversal · '+key, t => {
    const h = setup(t);
    for (const step of steps.slice(0,-1)) record(h,step);
    assert.equal(h.found(key),undefined);
    const last = steps.at(-1);
    record(h,last);
    const award = h.found(key);
    assert.ok(award?.name && award.note && award.theme && RARITIES.includes(award.rarity));
    assert.ok(award.games.some(g => g.id === last.id));
    assert.equal(new Set(award.games.map(g=>g.id)).size,award.games.length);
    assert.equal(h.read().found.length + h.read().hints.length,603);
    h.db.prepare('UPDATE entries SET excluded=1 WHERE game_id=?').run(last.id);
    assert.equal(h.found(key),undefined);
    h.db.prepare('UPDATE entries SET excluded=0 WHERE game_id=?').run(last.id);
    assert.deepEqual(h.found(key),award);
    h.db.prepare('UPDATE games SET hidden=1 WHERE id=?').run(last.id);
    assert.equal(h.found(key),undefined);
  });
}

test('a fresh deck has twenty-one themes and every clue has an independent example', t => {
  const {read} = setup(t);
  const {hints} = read();
  assert.equal(Object.keys(examples).length + aboutTheDeck.length,603);
  assert.equal(new Set(hints.map(x => x.theme)).size,21);
  assert.equal(new Set(hints.map(x => x.hint)).size,603);
  assert.equal(new Set(hints.map(x => x.clue)).size,603);
});

test('every card has one rarity, and harder ones are fewer from rare up', () => {
  const ids = [...Object.values(collections).flat(), ...expert].map(card => card[0]);
  assert.deepEqual([...rarity.keys()].sort(),ids.sort());
  const count = name => [...rarity.values()].filter(x => x === name).length;
  assert.ok(RARITIES.every(count));
  assert.ok(count('rare') > count('epic') && count('epic') > count('legendary'));
  assert.ok(expert.every(([id]) => !['common','uncommon'].includes(rarity.get(id))));
});

test('a single title never fills both sides of a pair and words cannot be substrings', t => {
  const h = setup(t);
  for (const action of titles('Sun and Moon', 'Sunshine', 'Moonlight', 'A sunken city', 'Moonstone')) record(h,action);
  assert.equal(h.found('eclipse'),undefined);
  h.db.exec("UPDATE games SET title='Moon!' WHERE id=4");
  assert.deepEqual(h.found('eclipse').games.map(x=>x.id),[1,4]);
  h.db.exec("UPDATE games SET title='Sun' WHERE id=1; UPDATE games SET title='Sun and Moon' WHERE id=4");
  assert.deepEqual(h.found('eclipse').games.map(x=>x.id),[1,4]);
  h.db.exec("UPDATE games SET hidden=1 WHERE id=1");
  assert.equal(h.found('eclipse'),undefined);
});

test('a longer title must match its base in full, including in reverse play order', t => {
  const h = setup(t);
  for (const action of titles('Portal Jump', 'Portal II', 'Portal: Still Here', 'Portal III')) record(h,action);
  assert.equal(h.found('subtitle'),undefined);
  assert.equal(h.found('sequel'),undefined);
  h.db.exec("UPDATE games SET title='PORTAL' WHERE id=1");
  assert.ok(h.found('sequel') && h.found('subtitle'));
  h.db.exec("UPDATE games SET title='Portal Jump' WHERE id=1; UPDATE games SET title='Portal' WHERE id=4");
  assert.ok(h.found('sequel') && h.found('subtitle'));
});

test('a missing time, overlapping sessions and six minutes between games cannot invent a hot swap', t => {
  const h = setup(t);
  h.play(1,january(1),'11:11',60,{confidence:'window'});
  h.play(2,january(1),'12:12');
  assert.equal(h.found('hour'),undefined);
  assert.equal(h.found('lunch'),undefined);
  assert.equal(h.found('wish'),undefined);
  h.play(1,january(2),'12:00',30);
  h.play(2,january(2),'12:28',20);
  h.play(1,january(2),'12:54',10);
  assert.equal(h.found('relay'),undefined);
  assert.equal(h.found('sandwich'),undefined);
  h.play(3,january(3),'11:50',10);
  assert.equal(h.found('lunch'),undefined);
  h.play(3,january(3),'12:06',42);
  assert.equal(h.found('relay'),undefined);
});

test('calendar calculations survive daylight saving, leap years and short months', t => {
  const h = setup(t);
  for (const d of ['2024-03-08','2024-03-11','2024-03-15']) h.play(1,d,'19:00');
  assert.ok(h.found('bridge') && h.found('appointment'));
  for (const d of ['2024-01-31','2024-03-31','2024-04-30']) h.play(2,d);
  assert.equal(h.found('standing'),undefined);
  h.play(3,'2023-09-12');
  h.play(3,'2024-09-13');
  assert.equal(h.found('byte'),undefined);
  h.play(3,'2023-09-13');
  assert.equal(h.found('byte').day,'2023-09-13');
  h.beat(1,'2024-02-28',null,'2024-02-30');
  assert.equal(h.found('finale'),undefined);
  assert.equal(h.found('nextDay'),undefined);
  h.beat(1,'2024-02-29',null,'2024-03-01');
  assert.ok(h.found('nextDay') && h.found('finale'));
});

test('backfill can remove a quiet stretch, a solo day or an every-other-day pattern', t => {
  const h = setup(t);
  for (const a of [...examples.tour,...days(12,14,16)]) record(h,a);
  assert.ok(h.found('tour') && h.found('alternate'));
  h.play(4,january(7),'20:00');
  h.play(1,january(15));
  assert.equal(h.found('tour'),undefined);
  assert.equal(h.found('solo'),undefined);
  assert.equal(h.found('alternate'),undefined);
  h.play(5,'2021-10-04');
  h.play(5,'2022-10-04');
  assert.ok(h.found('rescue'));
  h.play(5,'2022-04-30');
  assert.equal(h.found('rescue'),undefined);
});

test('the same pair must share an earlier day, even after many separate visits', t => {
  const h = setup(t);
  h.play(1,'2021-04-01');
  h.play(2,'2022-04-01');
  for (const d of ['2023-04-01','2024-04-01']) {
    h.play(1,d);
    h.play(2,d);
    assert.equal(h.found('reunion')?.day,d.startsWith('2024') ? d : undefined);
  }
  assert.equal(h.found('reunion').since,'2023-04-01');
});

test('all 603 in one library, complete removal, restore and one corrected session', t => {
  const h = setup(t);
  const {db} = h;
  let id = 5;
  // Give each story its own games. Isolate the sequences that require a
  // quiet day from the overlapping visits in the rest of the collection.
  const separate = {sandwich:22, crescendo:23, rotation:24, relay:25, fade:26, twice:27, rally:28, chairs:29, thereBack:30, golden:31, chain:18, fiveActs:19, magnet:17};
  for (const [key,steps] of Object.entries(examples)) {
    const ids = new Map();
    for (const action of steps) {
      if (!ids.has(action.id)) {
        ids.set(action.id,++id);
        const name = action.title || 'Quest ' + id;
        db.prepare('INSERT INTO games(id,title,norm_title,created_at,updated_at) VALUES(?,?,?,1,1)').run(id,name,name);
        db.prepare("INSERT INTO entries(id,game_id,title,platform,ext_id,first_seen_at) VALUES(?,?,?,'manual',?,1)").run(id,id,name,String(id));
      }
      const day = key === 'tour' ? action.day.replace('-01-', '-04-') :
        separate[key] ? '2018-06-' + separate[key] : action.day;
      record(h,{...action,id:ids.get(action.id),day});
    }
  }
  // long before everything else
  h.play(1,'2003-05-25');
  const first = h.read();
  assert.deepEqual(first.hints,[]);
  assert.equal(new Set(first.found.map(x=>x.name)).size,603);
  assert.deepEqual(first.found.map(x=>x.id).sort(),[...Object.keys(examples),...aboutTheDeck].sort());
  db.exec('UPDATE games SET hidden=1');
  assert.deepEqual(h.read().found,[]);
  assert.equal(h.read().hints.length,603);
  db.exec('UPDATE games SET hidden=0');
  assert.deepEqual(h.read(),first);
  db.prepare('DELETE FROM sessions WHERE started_at=?').run(at('2023-12-31','23:55'));
  const retained = new Set(h.read().found.map(x=>x.id));
  assert.deepEqual(first.found.filter(x=>!retained.has(x.id)).map(x=>x.id).sort(),['skeleton','year']);
});

test('a month of one needs the month to be over, and one visit elsewhere ends it', t => {
  const h = setup(t);
  for (const a of examples.devoted) record(h,a);
  assert.equal(h.read(at('2021-09-30','23:00')).found.some(x => x.id === 'devoted'),false);
  assert.equal(h.read(at('2021-10-01')).found.find(x => x.id === 'devoted').day,'2021-09-28');
  h.play(2,'2021-09-29');
  assert.equal(h.found('devoted'),undefined);
});

test('two copies of one sitting are not two visits, and an overlap breaks an exact sequence', t => {
  const h = setup(t);
  for (const time of ['09:00','09:05','10:00']) h.play(1,january(1),time,30);
  assert.equal(h.found('magnet'),undefined);
  h.play(1,january(1),'11:00',30);
  assert.ok(h.found('magnet'));
  for (const [time,n,id] of [['10:00',8,1],['11:00',13,2],['12:00',21,1],['12:20',34,2]]) h.play(id,january(2),time,n);
  assert.equal(h.found('golden'),undefined);
  for (const [time,n] of [['10:00',10],['11:00',20],['12:00',41]]) h.play(3,january(3),time,n);
  assert.equal(h.found('chain'),undefined);
  assert.ok(h.found('twice'));
});

test('a headliner who returns starts the tour again, and a shared or empty day ends it', t => {
  const h = setup(t);
  for (let id=6;id<13;id++) h.add(id,'Quest');
  const play = (...ids) => ids.forEach((id,i) => id && h.play(id,january(i+1)));
  play(1,2,3,1,4,5,6);
  assert.equal(h.found('headliners'),undefined);
  h.play(7,january(8));
  assert.equal(h.found('headliners').since,january(2));
  h.play(8,january(5),'18:00');
  assert.equal(h.found('headliners'),undefined);
});

test('one title: words, numerals, accents and other scripts', t => {
  const h = setup(t);
  const check = (key, title, earned) => {
    h.db.prepare('UPDATE games SET title=? WHERE id=1').run(title);
    assert.equal(!!h.found(key),earned,`${key} · ${title}`);
  };
  h.play(1,january(9));
  for (const [key,title,earned] of [
    ['roman','Street Fighter V',true], ['roman','Vitamin C',false], ['roman','Me and I',false], ['roman','XIII',false], ['roman','Final Quest XIIII',false],
    ['roman','Civilization VI™',true], ['missing','Pokémn',false], ['missing','Ōkm',false], ['missing','ペルソナ',false], ['missing','Spy',true], ['missing','1942',false],
    ['vintage','1942',true], ['vintage','Anno 1800',false], ['vintage','F1® 2021',true], ['vintage','Area 120495',false],
    ['brief','ペルソナ',false], ['brief','N++',true], ['brief','FEZ',true], ['brief','Okam',false], ['brief','!!!',false],
    ['twister','Final Fantasy',true], ['twister','Final Fantasy VII',false], ['twister','Portal 2',false], ['twister','Assassin’s Atlas',true],
    ['breath','A - b - c - d - e - f - g',false], ['breath','One Two Three Four Five Six Seven Eight',true],
  ]) check(key,title,earned);
});

test('dominoes skip articles and need two titles of two words or more', t => {
  const h = setup(t);
  const line = (...names) => { h.db.exec('DELETE FROM sessions'); titles(...names).forEach(a => record(h,a)); return h.found('dominoes'); };
  assert.equal(line('Into The','The Room'),undefined);
  assert.equal(line('Portal','Portal 2'),undefined);
  assert.equal(line('Round and Round'),undefined);
  assert.equal(line('Portal 2','2 Fast'),undefined);
  assert.deepEqual(line('Space Invaders','Dead Space').games.map(x => x.id),[2,1]);
  assert.deepEqual(line('Dead Space','Space Invaders').games.map(x => x.id),[1,2]);
});

test('a trilogy is beaten in order, and a newcomer must start later and finish sooner', t => {
  const h = setup(t);
  h.db.exec("UPDATE games SET title='Saga' WHERE id=1; UPDATE games SET title='Saga 2' WHERE id=2; UPDATE games SET title='Saga III' WHERE id=3");
  h.beat(1,january(5)); h.beat(2,january(4)); h.beat(3,january(6));
  assert.equal(h.found('trilogy'),undefined);
  h.beat(2,january(6));
  assert.equal(h.found('trilogy'),undefined);
  h.beat(3,january(7));
  assert.deepEqual(h.found('trilogy').games.map(x => x.id),[1,2,3]);
  h.beat(1,january(5),january(2)); h.beat(2,january(5),january(1)); h.beat(3,january(7),january(3));
  assert.equal(h.found('overtake'),undefined);
  h.beat(4,january(8),january(2));
  assert.deepEqual(h.found('overtake').games.map(x => x.id),[3,4]);
});

test('a juggler needs three different games inside seven days', t => {
  const h = setup(t);
  h.beat(1,january(2),january(1),january(3));
  h.beat(2,january(2),january(1),january(3));
  assert.equal(h.found('juggler'),undefined);
  h.beat(3,null,null,january(9));
  assert.equal(h.found('juggler'),undefined);
  h.beat(3,null,null,january(7));
  assert.equal(h.found('juggler').games.length,3);
  assert.equal(h.found('juggler').day,january(7));
});

test('the calendar is full with or without February 29', t => {
  const h = setup(t);
  for (const a of examples.everyDate.slice(0,-1)) record(h,a);
  h.play(1,'2024-02-29');
  assert.equal(h.found('everyDate'),undefined);
  assert.equal(h.read().hints.find(x => x.clue.includes('optional')).close,'2023-12-30');
  record(h,examples.everyDate.at(-1));
  assert.ok(h.found('everyDate'));
});

test('cards about the deck count the others, and follow every correction', t => {
  const h = setup(t);
  // one from each theme but Credits. Later play and unlocks can open several.
  h.db.exec("UPDATE games SET title='Ico' WHERE id=5");
  h.play(5,'2022-05-04','17:00');
  let shelf = 0;
  for (const key of ['leap','leet','quick','flame','arrivals','eclipse','wire','goodBoy','uZero','blackFriday','pantheon','eighties','cartridge','xTheEnd','mWeek','sdMole','dBeast','vTen']) {
    shelf += 100;
    for (const a of examples[key]) record(h,{...a,id:a.id+shelf});
  }
  assert.equal(h.found('keyring'),undefined);
  h.beat(4,'2024-04-30');
  const key = h.found('keyring');
  assert.ok(key.games.length);
  assert.ok(h.read().found.filter(x => x.id !== 'keyring' && x.theme !== 'Expert').some(x => x.day === key.day));
  h.db.exec('UPDATE games SET hidden=1 WHERE id=4');
  assert.equal(h.found('keyring'),undefined);
  assert.equal(h.found('halfway'),undefined);
  assert.equal(h.found('skeleton'),undefined);
});

test('ten discoveries on one day make a hat full of rabbits', t => {
  const h = setup(t);
  const day = '2024-02-29';
  h.db.exec("UPDATE games SET title='Ico' WHERE id=1");
  h.play(1,day,'13:37',5); // leap, leet, quick, brief
  h.play(1,day,'16:04',42); // lost, answer
  h.play(1,day,'18:00',59); // almost, magnet, crescendo
  assert.equal(h.read().found.filter(x => x.day === day).length,9);
  assert.equal(h.found('rabbits'),undefined);
  h.play(1,day,'21:09',10); // nines
  assert.equal(h.found('rabbits').day,day);
});

// Unlock each of these on its own day, then say whether the card was found.
function achieved(t, key, ...list) {
  const h = setup(t);
  list.forEach(([title, name, description], i) => record(h, { ...unlock(i+1,title,name,description) }));
  return !!h.found(key);
}

test('a difficulty that was only one of the choices, or only one act, is not the whole campaign', t => {
  const two = [['Gears of War 3','Crazy','Completed all campaign Acts on Insane Difficulty.'],['Gears of War 2','Suicide Missionary','Complete all campaign acts on Insane Difficulty']];
  for (const [last, earned] of [
    [['Gears of War 4','Hard','Completed all Campaign Acts on Hardcore or Insane difficulty'],false],
    [['Gears of War: Ultimate Edition','Act 1','Complete Act 1 on Insane Difficulty'],false],
    [['Gears 5','Rite','Completed all Chapters of the Hivebusters DLC on Insane'],false],
    [['Gears of War 4','Waves','Completed 50 consecutive waves of Horde as Sniper on Insane in a squad (any map)'],false],
    [['Gears of War 2','Again','Complete all campaign acts on Insane Difficulty'],false],
    [['Gears of War 4','Night','Completed all Campaign Acts on Insane difficulty'],true],
    [['Gears of War','Commando','Complete all acts on Insane Difficulty'],true],
  ]) assert.equal(achieved(t,'insane',...two,last),earned,last.join());
});

test('a remake is the same chapter, and one collection can hold several', t => {
  const act = 'Complete all acts on Insane Difficulty';
  assert.equal(achieved(t,'insane',['Gears of War','Commando',act],['Gears of War: Ultimate Edition','Commando',act],['Gears of War: Reloaded','Commando',act]),false);
  assert.equal(achieved(t,'reclaimer',['Halo: The Master Chief Collection','Legend','Complete all campaigns on Legendary difficulty.']),true);
  assert.equal(achieved(t,'spectre',['Mass Effect Legendary Edition','Insanity I','Complete Mass Effect 1, 2 or 3 on Insanity without changing difficulty']),false);
  assert.equal(achieved(t,'spectre',['Mass Effect Legendary Edition','Insanity II','Complete two games in Mass Effect Legendary Edition on Insanity without changing difficulty']),true);
  assert.equal(achieved(t,'knifeFight',['Resident Evil 4 (2005)','a','Use a knife'],['Resident Evil 4','b','Use a knife'],['Resident Evil 5','c','Use a knife']),false);
  assert.equal(achieved(t,'mileHigh',['Saints Row','Mile High Club','Jump.']),false);
  assert.equal(achieved(t,'cleanHands',['Ghosts','a','Kill everyone without taking damage'],['Alone','b','Finish without killing anyone']),false);
});

test('Red Dead Redemption has to be beaten in the order the story happened', t => {
  const h = setup(t);
  for (const a of beaten('Red Dead Redemption','Red Dead Redemption 2')) record(h,a);
  assert.equal(h.found('redeemed'),undefined);
  h.beat(1,'2022-03-02');
  assert.equal(h.found('redeemed'),undefined);
  h.beat(1,'2022-03-03');
  assert.equal(h.found('redeemed').since,'2022-03-02');
});

test('an unlock without a time, a locked one and one from the future count for nothing', t => {
  const h = setup(t);
  for (const a of examples.uSpotless) record(h,a);
  assert.ok(h.found('uSpotless'));
  h.db.exec('UPDATE achievements SET unlocked_at=NULL WHERE id=1');
  assert.equal(h.found('uSpotless'),undefined);
  assert.equal(h.found('uTen'),undefined);
  h.db.exec("UPDATE achievements SET unlocked_at=(SELECT max(unlocked_at) FROM achievements), unlocked=0 WHERE id=1");
  assert.equal(h.found('uSpotless'),undefined);
  h.db.exec('UPDATE achievements SET unlocked=1');
  assert.ok(h.found('uSpotless'));
  assert.equal(h.read(at('2022-05-04','11:00')).found.length,0);
});

test('what the unlocks earned is kept through play, and follows every change to them', t => {
  const h = setup(t);
  for (const a of examples.uSpotless) record(h,a);
  let reads = 0;
  const { prepare } = h.db;
  h.db.prepare = sql => { if (/FROM achievements NOT INDEXED/.test(sql)) reads++; return prepare.call(h.db, sql); };
  const reread = what => { const before = reads; const found = h.found('uSpotless'); return [what, reads > before, !!found]; };
  assert.deepEqual(reread('first'), ['first', true, true]);
  h.play(2,'2026-05-01');
  h.beat(3,'2026-05-02');
  assert.deepEqual(reread('play'), ['play', false, true]);
  for (const [sql, still] of [
    ["UPDATE games SET title='Other' WHERE id=1", true],
    ["UPDATE achievements SET name='Other' WHERE id=1", true],
    ['UPDATE games SET hidden=1 WHERE id=1', false],
    ['UPDATE games SET hidden=0 WHERE id=1', true],
    ['UPDATE entries SET excluded=1 WHERE id=1', false],
    ['UPDATE entries SET excluded=0 WHERE id=1', true],
    ["INSERT INTO achievements(id,entry_id,ach_id,name,unlocked,first_seen_at,updated_at) VALUES(9999,1,'late','Late',0,1,1)", false],
    ['DELETE FROM achievements WHERE id=9999', true],
  ]) {
    h.db.exec(sql);
    assert.deepEqual(reread(sql), [sql, true, still]);
  }
});

test('an unlock dated ahead of the clock counts from its time on, with nothing written', t => {
  const h = setup(t);
  record(h,{ id:1, unlock:true, day:'2024-05-01', time:'12:00' });
  record(h,{ id:1, unlock:true, day:'2024-12-25', time:'12:00' });
  const has = now => h.read(now).found.some(x => x.id === 'uGift');
  assert.equal(has(at('2024-06-01')), false);
  assert.equal(has(at('2024-12-25','11:59')), false);
  assert.equal(has(at('2024-12-25','12:00')), true);
  assert.equal(has(at('2024-12-26')), true);
  assert.equal(has(at('2024-06-01')), false, 'a clock set back');
});

test('the days of the unlocks follow the time zone', t => {
  const h = setup(t), zone = process.env.TZ;
  t.after(() => { if (zone == null) delete process.env.TZ; else process.env.TZ = zone; });
  process.env.TZ = 'America/New_York';
  record(h,{ id:1, unlock:true, day:'2024-12-25', time:'22:00' });
  const now = at('2026-12-31');
  const day = () => { let found; unlockStories(h.db, now, (key, on) => { if (key === 'uGift') found = on; }, () => {}); return found; };
  assert.equal(day(), '2024-12-25');
  process.env.TZ = 'Asia/Tokyo';
  assert.equal(day(), undefined);
  process.env.TZ = 'America/New_York';
  assert.equal(day(), '2024-12-25');
});

test('a release known only by its year is no birthday, and its age is counted from the end of it', t => {
  const h = setup(t);
  record(h,aged('2012-01-01','2012-01-01')[0]);
  h.play(1,'2022-01-01');
  for (const key of ['launchDay','launchWeek','cakeDay','tenCandles','vintage10']) assert.equal(h.found(key),undefined,key);
  h.play(1,'2022-12-31');
  assert.ok(h.found('vintage10'));
});

test('an account that does not say which console says nothing about consoles', t => {
  const h = setup(t);
  for (const a of systems('2020-12-04','xbox','psn')) record(h,a);
  assert.equal(h.found('twoSystems'),undefined);
  assert.equal(h.found('newMachine'),undefined);
  h.db.prepare("UPDATE entries SET meta=? WHERE id=1").run(JSON.stringify({devices:['XboxOne','XboxSeries']}));
  h.db.prepare("UPDATE entries SET meta=? WHERE id=2").run(JSON.stringify({category:'ps4_game'}));
  assert.equal(h.found('twoSystems').games.length,2);
  assert.deepEqual(h.found('newMachine').games.map(g => g.id),[1]);
});

test('one title fills one place in a hunt, and a word inside another is not a find', t => {
  const h = setup(t);
  for (const a of hunt('Cat and Dog','Wolfenstein','Bearing','Lion','Fox')) record(h,a);
  assert.equal(h.found('zoo'),undefined);
  for (const a of hunt('Cat and Dog','Shark','Bee','Lion','Fox')) h.db.prepare('UPDATE games SET title=? WHERE id=?').run(a.title,a.id);
  assert.match(h.found('zoo').note,/Cat, Shark, Bee, Lion and Fox/);
});

test('cards about themes, rarities and discovery days follow what was found', t => {
  const h = setup(t);
  for (const d of [1,2]) h.play(1,'2022-05-0'+(d+3),'12:00',[5,7][d-1]);
  assert.equal(h.found('hatTrick'),undefined);
  h.play(1,'2022-05-06','12:00',13);
  assert.equal(h.found('hatTrick').since,'2022-05-04');
  assert.equal(h.found('constellation'),undefined);
  [5,7,13,24,59,90,99,100,111,123,194,222,256,720,88,101,180,365].forEach((n,i) => h.play(2,'2022-07-'+String(i+1).padStart(2,'0'),'10:00',n));
  ['metronome','fade','twice','bells'].forEach((k,i) => examples[k].forEach(a => record(h,{...a,id:i+1,day:a.day.replace('2024-01','2024-0'+(i+1))})));
  assert.equal(h.found('constellation'),undefined);
  for (const action of [...examples.sideB,...examples.stationBreak]) record(h,action);
  assert.match(h.found('constellation').note,/Stopwatch/);
});

test('dares ask for the exact minute, and an evening in the wrong week is no dare', t => {
  const h = setup(t);
  const check = (key, day, time, minutes, earned) => {
    h.db.exec('DELETE FROM sessions');
    h.play(2,day,time,minutes);
    assert.equal(!!h.found(key),earned,[key,day,time,minutes].join());
  };
  for (const args of [
    ['dFirstFoot','2024-01-01','01:00',10,false], ['dFirstFoot','2024-01-01','00:59',10,true],
    ['dPalindrome','2024-03-05','12:21',69,false], ['dPalindrome','2024-03-05','23:32',18,false], ['dPalindrome','2024-03-05','23:32',149,false], ['dPalindrome','2024-03-05','23:32',38,false], ['dPalindrome','2024-03-05','23:32',28,true],
    ['dPalindrome','2024-03-05','10:01',70,true], ['dEcho','2024-03-05','00:05',1205,true], ['dEcho','2024-03-05','00:05',5,false], ['dEcho','2024-03-05','01:45',144,false],
    ['dLetters','2024-03-05','12:00',6,true], ['dLetters','2024-03-05','12:00',7,false],
    ['dCinderella','2024-03-05','23:30',31,false], ['dSchool','2024-03-07','18:00',300,false], ['dSchool','2024-03-08','16:59',300,false], ['dSchool','2024-03-08','17:00',299,false],
    ['dScaries','2024-03-03','22:00',180,false], ['dScaries','2024-03-03','22:00',181,true], ['dScaries','2024-03-04','22:00',240,false],
    ['dDesk','2024-03-05','12:00',60,true], ['dDesk','2024-03-05','12:01',60,false], ['dDesk','2024-03-09','12:00',60,false], ['dDesk','2024-03-05','12:00',19,false],
    ['dBeast','2024-03-05','06:06',66,true], ['dBeast','2024-03-05','06:06',65,false], ['dDate','2024-03-09','12:00',9,false], ['dDate','2024-03-10','12:00',10,true],
    ['dYear','2024-03-05','20:24',10,true], ['dYear','2024-03-05','20:25',10,false], ['dYear','2024-03-05','08:24',10,false],
    ['dStamp','2024-03-14','03:14',10,true], ['dStamp','2024-12-10','00:10',10,true], ['dStamp','2024-03-14','14:03',10,false],
    ['dTwin','2024-03-05','00:00',10,false], ['dTwin','2024-03-05','23:23',10,true], ['dTwin','2024-03-05','23:11',10,false], ['dWrong','2024-03-05','12:00',2,false],
    ['kOff','2024-03-09','17:00',10,false], ['kOff','2024-03-08','17:00',10,true], ['kFives','2024-03-05','05:55',10,true], ['kAdvert','2024-03-05','10:11',10,false],
  ]) check(...args);
});

test('strange dates do the sums, and a birthday needs its guest', t => {
  const h = setup(t);
  const check = (key, day, title, earned) => {
    h.db.exec('DELETE FROM sessions');
    h.db.prepare('UPDATE games SET title=? WHERE id=1').run(title);
    h.play(1,day);
    assert.equal(!!h.found(key),earned,[key,day,title].join());
  };
  for (const args of [
    ['sdMirror','2020-02-02','Quest',true], ['sdMirror','2021-12-02','Quest',true], ['sdMirror','2020-02-20','Quest',false],
    ['sdRoot','2025-05-05','Quest',true], ['sdRoot','2025-04-05','Quest',false], ['sdTimes','2026-02-13','Quest',true], ['sdPlus','2026-06-20','Quest',true], ['sdPlus','2026-06-21','Quest',false],
    ['sdPrime','2017-03-05','Quest',true], ['sdPrime','2017-03-01','Quest',false], ['sdPrime','2026-03-05','Quest',false],
    ['sdFifth','2026-05-29','Quest',true], ['sdFifth','2026-05-22','Quest',false], ['sdHundred','2024-04-09','Quest',true], ['sdHundred','2024-04-10','Quest',false], ['sdHundred','2025-04-10','Quest',true],
    ['sdHedgehog','2024-06-23','Quest',false], ['sdHedgehog','2024-06-23','Supersonic',false], ['sdHedgehog','2024-06-22','Sonic Mania',false],
    ['sdPocket','2024-02-27','Poke\u0301mon Snap',true], ['sdPellet','2024-05-22','Ms. PAC-MAN',true], ['sdWorldOne','2024-09-13','Marionette',false],
  ]) check(...args);
});

test('devotion counts whole runs: a missed day, week or month starts them again', t => {
  const h = setup(t);
  const check = (key, earned, ...steps) => {
    h.db.exec('DELETE FROM sessions');
    for (const a of steps.flat()) record(h,a);
    assert.equal(!!h.found(key),earned,key);
  };
  check('vFortnight',false,run('2022-06-01',13),run('2022-06-15',13));
  check('vHoneymoon',false,run('2022-06-01',1),run('2022-06-03',9));
  check('vSundays',false,run('2022-05-01',9,7),run('2022-07-10',9,7));
  check('vHalfYear',false,monthly(2021,5),days('2021-07-14','2021-08-14'));
  check('vHeadFirst',false,days('2022-01-01'),run('2022-04-11',10,1,{time:'10:00',minutes:600}));
  check('vDayWeek',false,run('2022-06-01',5,1,{minutes:240}),run('2022-06-08',1,1,{minutes:240}));
  check('vWeekend',false,run('2022-06-05',2,1,{minutes:300}));
  check('vTrio',false,run('2022-06-01',9,2).flatMap((x,i) => [x,...(i % 2 ? [{...x,id:2}] : []),...(i % 2 ? [] : [{...x,id:3}])]));
  check('vForty',false,run('2021-07-05',45,7));
  check('dLadder',false,[10,20,30,30,40,50].map((n,i) => session('2022-06-0'+(i+1),'12:00',n)));
  check('dLadder',false,[10,20,30,40].map((n,i) => session('2022-06-0'+(i+1),'12:00',n)),session('2022-06-06','12:00',50));
  check('dHabit',false,['21:00','21:05','20:58','21:09','21:02'].map((time,i) => session('2022-06-0'+(i+1),time)));
});

test('new crossovers stay with whole words, and one of two is not both', t => {
  for (const [key, earned, ...list] of [
    ['xFishing',false,['A','a','A selfish act.'],['B','b','Fish.'],['C','c','Fish.']],
    ['xSins',false,['A','a','Pride of place.'],['B','Envy','x'],['C','Greed','x']],
    ['xUpDown',false,['A','a','Heaven.'],['B','b','Heaven again.']],
    ['xCatsDogs',false,['A','a','A cat.'],['B','b','Two cats.']],
    ['xAgain',false,['A','a','Start a new game.'],['B','b','New Game Plus.']],
    ['xNoTakeBacks',false,['A','a','Beat Iron Man.'],['B','b','Survive permadeath.']],
    ['xTheEnd',false,['A','Not The End','x']],
    ['xValve',false,['Half-Life','a','x'],['Half-Life 2','b','x'],['Portal','c','x']],
  ]) assert.equal(achieved(t,key,...list),earned,key);
});

test('five letters need five days in a row, and the countdown its own order', t => {
  const h = setup(t);
  const letters = [['Mario',1],['Nioh',2],['Okami',4],['Portal',5],['Quake',6]];
  for (const [i,[title,d]] of letters.entries()) record(h,{ ...session('2010-05-0'+d,'12:00',10,i+1), title });
  assert.equal(h.found('eLetters'),undefined,'a day was skipped');
  record(h,{ ...session('2010-05-03','12:00',10,6), title:'Zelda' });
  assert.equal(h.found('eLetters'),undefined,'and Z does not come after N');
  // the day before each of the last three brings a letter that carries the row on
  for (const [i,[title,d]] of [['Limbo',2],['Myst',3],['Nioh 2',4],['Okami HD',5],['Portal 2',6]].entries()) record(h,{ ...session('2010-05-0'+d,'14:00',10,i+10), title });
  assert.deepEqual(h.found('eLetters').games.map(g => g.title),['Limbo','Myst','Nioh 2','Okami HD','Portal 2']);
  [40,50,30,20,10].forEach((n,i) => h.play(1,'2010-06-01',(10+i)+':00',n));
  assert.equal(h.found('eCountdown'),undefined);
});

test('achievement cards: a month of days has no gap, and a mirror needs letters', t => {
  const h = setup(t);
  const name = (n, d) => record(h, pop('2022-05-'+String(d).padStart(2,'0'),'12:00',{ name:n }));
  for (const [i,n] of ['1221','Oo','Racecars',null].entries()) name(n,i+1);
  assert.equal(h.found('uMirror'),undefined);
  for (let d=1; d<=31; d++) if (d !== 16) name('Step '+d,d);
  assert.equal(h.found('uThirty'),undefined,'thirty days, one of them missing in the middle');
  name('Step',16);
  assert.equal(h.found('uThirty').day,'2022-05-30');
});

test('stories that must come in order, and editions that are the same game', t => {
  const h = setup(t);
  for (const a of beaten('God of War Ragnarök','God of War')) record(h,a);
  assert.equal(h.found('gBoy'),undefined);
  for (const a of beaten('Persona 5','Persona 5 Royal')) record(h,{ ...a, id:a.id+10 });
  assert.equal(h.found('gMasks'),undefined);
  for (const [i,n] of ['Hearts of Iron','The Last of Us','The Last of Us Part I'].entries()) record(h,{ ...finish('2022-04-0'+(i+1),null,null,i+20), title:n });
  assert.equal(h.found('gEndure'),undefined);
});

test('the three new clues ignore near misses, overlap and window estimates', t=>{
  const h=setup(t);
  h.play(1,'2016-05-17','10:00',22);
  h.play(2,'2016-05-17','10:23',38);
  for(const action of examples.sideB) record(h,action.time==='13:00'?{...action,minutes:16}:action);
  for(const action of examples.partySpell) record(h,action.id===2?{...action,time:'10:10'}:action);
  h.play(1,'2016-05-20','10:00',22,{confidence:'window'});
  h.play(2,'2016-05-20','10:22',38);
  for (const id of ['stationBreak','sideB','partySpell']) assert.equal(h.found(id),undefined);
});
