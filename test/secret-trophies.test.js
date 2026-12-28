import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { secretTrophies } from '../src/services/secret-trophies.js';
import { collections } from '../src/services/secret-cards.js';
import { expert } from '../src/services/secret-expert.js';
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
  assert.equal(empty.hints.length,200);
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
  assert.equal(read().found.length+read().hints.length,200);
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
const examples = {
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
};
// These four count the other cards, so they have tests of their own.
const aboutTheDeck = ['keyring','rabbits','halfway','skeleton'];

function record(h, action) {
  if (!h.db.prepare('SELECT 1 FROM games WHERE id=?').get(action.id)) h.add(action.id,'Quest');
  const {id, day, title, time, minutes, start, done} = action;
  if (title) h.db.prepare('UPDATE games SET title=? WHERE id=?').run(title,id);
  if (action.finish) h.beat(id,day,start,done);
  else h.play(id,day,time,minutes);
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
    assert.equal(h.read().found.length + h.read().hints.length,200);
    h.db.prepare('UPDATE entries SET excluded=1 WHERE id=?').run(last.id);
    assert.equal(h.found(key),undefined);
    h.db.prepare('UPDATE entries SET excluded=0 WHERE id=?').run(last.id);
    assert.deepEqual(h.found(key),award);
    h.db.prepare('UPDATE games SET hidden=1 WHERE id=?').run(last.id);
    assert.equal(h.found(key),undefined);
  });
}

test('a fresh deck has ten themes and every clue has an independent example', t => {
  const {read} = setup(t);
  const {hints} = read();
  assert.equal(Object.keys(examples).length + aboutTheDeck.length,200);
  assert.equal(new Set(hints.map(x => x.theme)).size,10);
  assert.equal(new Set(hints.map(x => x.hint)).size,200);
  assert.equal(new Set(hints.map(x => x.clue)).size,200);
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

test('all 200 in one library, complete removal, restore and one corrected session', t => {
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
  const first = h.read();
  assert.deepEqual(first.hints,[]);
  assert.equal(new Set(first.found.map(x=>x.name)).size,200);
  assert.deepEqual(first.found.map(x=>x.id).sort(),[...Object.keys(examples),...aboutTheDeck].sort());
  db.exec('UPDATE games SET hidden=1');
  assert.deepEqual(h.read().found,[]);
  assert.equal(h.read().hints.length,200);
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
  // one from each theme but Credits
  h.db.exec("UPDATE games SET title='Ico' WHERE id=5");
  h.play(5,'2022-05-04','17:00');
  for (const key of ['leap','leet','quick','flame','arrivals','eclipse','wire']) for (const a of examples[key]) record(h,a);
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

test('seven discoveries on one day make a hat full of rabbits', t => {
  const h = setup(t);
  const day = '2024-02-29';
  h.db.exec("UPDATE games SET title='Ico' WHERE id=1");
  h.play(1,day,'13:37',5); // leap, leet, quick, brief
  h.play(1,day,'16:04',42); // lost, answer
  assert.equal(h.read().found.filter(x => x.day === day).length,6);
  assert.equal(h.found('rabbits'),undefined);
  h.play(1,day,'18:00',60); // dot, hour, magnet
  assert.equal(h.found('rabbits').day,day);
});
