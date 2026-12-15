import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { Settings } from '../src/services/settings.js';
import { importRows } from '../src/services/importer.js';
import { importYamtrack } from '../src/services/yamtrack.js';

function run(t, rows) {
  const db = openDb(':memory:');
  t.after(() => db.close());
  const settings = new Settings(db).all();
  const load = () => importRows(db, rows, { settings });
  const totals = () => db.prepare('SELECT title, playtime_min FROM entries ORDER BY id').all().map(r => [r.title,r.playtime_min]);
  return { load, totals };
}

test('spreadsheet durations keep explicit units, decimal commas and clock rollovers', t => {
  const cases = [['6h',360],['1h 05m',65],[' 105:05:59 ',6306],['0:00:30',1],
    ['12,5 hours',750],['1.5h',90],['75 min',75],['4 hours 7 minutes',247],['0h',0],['1,234',74040]];
  const rows = cases.map(([playtime_hours],i) => ({ title:'Entry '+i, playtime_hours }));
  const {load,totals} = run(t,rows);
  const result = load();
  assert.deepEqual(totals(), cases.map(([,minutes],i) => ['Entry '+i,minutes]));
  assert.equal(result.invalid_playtimes || 0,0);
  assert.equal(load().unchanged,rows.length);
});

test('impossible clocks and unreadable totals warn without inventing time or losing games', t => {
  const bad = ['0:99','1:59:60','99:60:01','1h 72m','lots','-12','1.2.3', [34]];
  const rows = bad.map((playtime_hours,i) => ({ title:'Bad clock '+i, playtime_hours }));
  rows.push({title:'Unreadable minutes',playtime_minutes:'none'}, {title:'No time yet'}, {title:'Blank',hours:'   '}, {title:'Zero',minutes:0});
  const {load,totals} = run(t,rows);
  const result = load();
  assert.deepEqual(totals(),rows.map(r => [r.title,0]));
  assert.equal(result.invalid_playtimes,bad.length+1);
  assert.equal(result.invalid_playtime_titles.length,5);
  assert.equal(result.invalid_playtime_titles[0],'Bad clock 0');
});

test('a broken total never erases previous time, sessions or a good minutes column', t => {
  const {load,totals} = run(t, [
    {title:'Keep',hours:4}, {title:'Keep',hours:'0:97'},
    {title:'Session',hours:'?',sessions:[{date:'2025-03-01',minutes:42}]},
    {title:'Minutes',minutes:81,hours:'0:92'}, {title:'Blank minutes',minutes:'  ',hours:'2h'},
  ]);
  assert.equal(load().invalid_playtimes,2);
  assert.deepEqual(totals(),[['Keep',240],['Session',42],['Minutes',81],['Blank minutes',120]]);
  load();
  assert.deepEqual(totals(),[['Keep',240],['Session',42],['Minutes',81],['Blank minutes',120]]);
});

test('Yamtrack replays keep valid time and name broken clocks before combining rows', t => {
  const db = openDb(':memory:');
  t.after(() => db.close());
  const settings = new Settings(db).all();
  const data = 'media_id,media_type,title,progress\n1,game,Lake,0:99\n1,game,Lake,1h 30min\n2,game,Hill,1h 90min\n3,game,Trail,75min\n';
  for (let i=0; i<2; i++) {
    const result = importYamtrack(db,data,{settings});
    assert.equal(result.invalid_playtimes,2);
    assert.deepEqual(result.invalid_playtime_titles,['Lake','Hill']);
    assert.deepEqual(db.prepare('SELECT playtime_min FROM entries ORDER BY id').all().map(r=>r.playtime_min),[90,0,75]);
  }
});
