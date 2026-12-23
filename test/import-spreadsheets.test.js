import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCsv, numberOf, importRows } from '../src/services/importer.js';
import { openDb } from '../src/db.js';
import { Settings } from '../src/services/settings.js';

for (const [name,data,prompt] of [
  ['an unquoted decimal comma', 'title,hours\nLake,12,5', /line 2.*3.*2.*quot/i],
  ['a number in a split title', 'title,hours\nPortal,2,104', /line 2.*3.*2.*quot/i],
  ['a note with no closing quote', 'title,hours,notes\nLake,2,"unfinished\nHill,10,another game', /line 2.*quote/i],
  ['a repeated hours header', 'title,Playtime hours,playtime_hours\nLake,18,1', /column.*2.*3.*playtime_hours/i],
  ['two title headers', '\uFEFFTitle,TITLE,minutes\nWind,Lake,18', /column.*1.*2.*title/i],
  ['text after a closed quote', 'title,minutes\n"Lake" Side,90', /line 2.*quote/i],
  ['a bad tab paste', 'title\tminutes\nLake\t1\t20', /line 2.*3.*2/i],
  ['an unclosed quote at end of file', 'title,hours\nLake,"12', /line 2.*quote/i],
  ['a broken row after a multi-line note', '\r\n title,minutes,notes\r\n"Lake",12,"line 1\r\nline 2"\r\nHill,1,2,3', /line 5.*4.*3/i],
]) test('Spreadsheet stops before a shifted row • '+name,()=>{
  assert.throws(()=>parseCsv(data),e=>e.status===400 && prompt.test(e.message));
});

for (const [name,csv,expected] of [
  ['inch marks in unquoted names','title,minutes\nMy 32" Game,60\nHill,80',[['My 32" Game','60'],['Hill','80']]],
  ['spaces, escaped quotes and line breaks','\uFEFFTitle,minutes,notes\r\n "Lake ""2""" ,75,"first\r\nsecond"', [['Lake "2"','75']]],
  ['a short row with an optional field','title,minutes,notes\nLake,30',[['Lake','30']]],
  ['a semicolon file','title;minutes;ignored\nLake;30;Yes',[['Lake','30']]],
  ['an Excel paste','title\tminutes\nWarhammer 40,000\t100',[['Warhammer 40,000','100']]],
  ['two quoted decimal commas','title,minutes\n"Lake, Side","90,5"',[['Lake, Side','90,5']]],
]) test('Spreadsheet keeps valid input • '+name,()=>{
  assert.deepEqual(parseCsv(csv).map(x=>[x.title,x.minutes]),expected);
});

test('Number grouping cannot silently turn two amounts into one',()=>{
  for (const n of ['1 2','4 5.0','1,2.3','1.2,3','1.2345,1',"1'23",'12,3,456.7','9 000 00','2 0 0','1\t2']) {
    assert.ok(Number.isNaN(numberOf(n)),n);
  }
  for (const n of ['1234.5',"1'234.5",'1\u00a0234,5','1\u202f234,5','1.234,5','1,234.5','1 234.50'])assert.equal(numberOf(n),1234.5,n);
});

test('Mixed JSON leaves bad titles out and reports unreadable sessions without inventing minutes',t=>{
  const db=openDb(':memory:');
  t.after(()=>db.close());
  const date='2024-04-14';
  const rows=[{title:true,minutes:900},{title:0,minutes:25},{title:'Lake',minutes:180,sessions:[
    {date,minutes:'25'},{date,minutes:true},{date,minutes:[10]},{date,minutes:-20},{date,minutes:'3e3'},
    {date:'no date',minutes:10},null,[],{date:'2099-04-14',minutes:20}
  ]}];
  for(let pass=0;pass<2;pass++){
    const res=importRows(db,rows,{settings:new Settings(db).all()});
    assert.equal(res.skipped,1);
    assert.equal(res.skipped_sessions,8);
    assert.deepEqual(res.skipped_session_titles,['Lake']);
    assert.deepEqual(db.prepare('SELECT title, playtime_min FROM entries ORDER BY title').all().map(x=>[x.title,x.playtime_min]),[['0',25],['Lake',180]]);
    assert.equal(db.prepare("SELECT SUM(minutes) n FROM sessions WHERE kind='play'").get().n,25);
  }
});

for(const [heading,value,expected] of [
  ['Play Time (Hours)','1.5',90], ['Playtime (mins)','42',42], ['Time played (h)','2',120],
  ['Time played (seconds)','3600',60], ['Playtime (h)','7',420], ['Play Time','1:15',75],
  ['Minutes Played','47',47], ['Total Playtime (Seconds)','3599',60], ['Play Time (Minutes)','90',90],
]){
  test('Pasted heading • '+heading,t=>{
    const db=openDb(':memory:');
    t.after(()=>db.close());
    const csv='Title,'+heading+'\nHill,'+value;
    const rows=parseCsv(csv);
    const settings=new Settings(db).all();
    assert.equal(importRows(db,rows,{settings}).baseline_minutes,expected);
    assert.equal(importRows(db,rows,{settings}).unchanged,1);
    assert.equal(db.prepare('SELECT SUM(playtime_min) n FROM entries').get().n,expected);
  });
}
test('Two versions of a heading with the same units still require a choice',()=>{
  assert.throws(()=>parseCsv('Title,Playtime (mins),playtime_minutes\nHill,20,500'),/columns 2 and 3/i);
});

test('A plain Seconds column still counts, rounded once to the closest minute',t=>{
  const db=openDb(':memory:');
  t.after(()=>db.close());
  const rows=parseCsv('Title,Seconds\nOverlook,5400');
  assert.equal(importRows(db,rows,{settings:new Settings(db).all()}).baseline_minutes,90);
});
test('Headings that compete for the same hours or minutes cannot silently replace each other',()=>{
  for(const pair of ['Hours,Play Time (Hours)','Minutes Played,Playtime (mins)','Seconds,Playtime (seconds)']){
    assert.throws(()=>parseCsv('Title,'+pair+'\nLake,15,120'),/Columns 2 and 3/i);
  }
});
test('Two different totals show the title and the chosen minutes while rounded exports stay quiet', t=>{
  const db=openDb(':memory:');
  t.after(()=>db.close());
  const settings=new Settings(db).all();
  const report=importRows(db,parseCsv('Title,Hours,Minutes\nLake,2,15\nMatch,2.1,125\nRounded,0.1,3'),{settings});
  assert.equal(report.baseline_minutes,143);
  assert.equal(report.warnings?.length,1);
  assert.match(report.warnings[0],/Lake.*15.*minutes.*2:15/);
});

test('a damaged title keeps its readable part, and nothing else makes a game', () => {
  const db = openDb(':memory:');
  importRows(db, [{ title: 'Pok\u0000\u0001emon', platform: 'snes', playtime_minutes: 60 }, { title: '\u0000', platform: 'snes', playtime_minutes: 5 }], {});
  assert.deepEqual(db.prepare('SELECT g.title a, e.title b FROM games g JOIN entries e ON e.game_id = g.id').all().map((x) => [x.a, x.b]), [['Pokemon', 'Pokemon']]);
});
