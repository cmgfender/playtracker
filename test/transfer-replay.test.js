import test from 'node:test';
import assert from 'node:assert/strict';
import {openDb} from '../src/db.js';
import {Settings} from '../src/services/settings.js';
import {findOrCreateGame} from '../src/services/library.js';
import {readPlaythrough, insertPlaythrough} from '../src/services/playthroughs.js';
import {correctHours} from '../src/api/routes/librarian.js';
import {exportChunks, importRows, parseCsv} from '../src/services/importer.js';

const title = 'Super Smash Bros. Melee';
const instant = Date.UTC(2023,5,12,16);
const library = t => {
  const db = openDb(':memory:');
  t.after(() => db.close());
  const settings = new Settings(db).all();
  const remember = (minutes, year, system = 'GameCube', name = title) => {
    const game = findOrCreateGame(db,{title:name},{now:instant});
    const play = readPlaythrough(db,game,{platform:system, minutes, year, separate:true},{now:instant});
    play.kept_playing = true;
    return insertPlaythrough(db,game,play,{now:instant,settings});
  };
  const file = format => {
    const data = [...exportChunks(db,format)].join('');
    return format === 'json' ? JSON.parse(data).games : parseCsv(data);
  };
  const load = (rows,format) => importRows(db,rows,{settings,ownExport:format === 'json'});
  const edit = (id,minutes) => correctHours(db, db.prepare('SELECT * FROM entries WHERE id=?').get(id), minutes, settings);
  const totals = () => db.prepare('SELECT playtime_min FROM entries ORDER BY id').all().map(r=>r.playtime_min);
  return {db, remember, file, load, edit, totals};
};

for (const format of ['json','csv']) {
  for (const legacy of [false,true]) for (const year of [null,2003]) {
    for (const [initial,change] of [[600,420],[420,600],[600,0],[0,300]]) {
      test([format,legacy?'pre-ID':'current',year||'undated',initial,'corrected to',change,'then replayed'].join(' '), t => {
        const a=library(t), b=library(t);
        a.remember(initial,year);
        const file=a.file(format);
        if (legacy) delete file[0].play_id;
        assert.equal(b.load(file,format).entries_created,1);
        b.edit(1,change);
        const state=b.file('json');
        for (let i=0;i<2;i++) {
          const result=b.load(file,format);
          assert.equal(result.kept_plays,1);
          assert.deepEqual(result.kept_play_titles,[title]);
          assert.equal(result.entries_created,0);
          assert.equal(result.baseline_minutes,0);
          assert.deepEqual(b.totals(),[change]);
          assert.deepEqual(b.file('json'),state);
        }
      });
    }
  }
  test(format+' • two genuine plays entered in the same millisecond, edited to identical lengths and replayed in reverse',t=>{
    const a=library(t), b=library(t);
    a.remember(330,2002);
    a.remember(600,2002);
    const file=a.file(format);
    assert.notEqual(file[0].play_id,file[1].play_id);
    b.load(file,format);
    b.edit(2,330);
    assert.equal(b.load(file.reverse(),format).kept_plays,1);
    assert.deepEqual(b.totals(),[330,330]);
    b.edit(1,125);
    assert.equal(b.load(file.reverse(),format).kept_plays,2);
    assert.deepEqual(b.totals(),[125,330]);
    assert.equal(a.load(b.file(format),format).kept_plays,2);
    assert.deepEqual(a.totals(),[330,600]);
  });
  test(format+' • renamed play, cleared finish date and new unrelated game in one file', t=>{
    const a=library(t), b=library(t);
    a.remember(240,2002);
    a.db.prepare("UPDATE games SET status='beaten', beaten_on='2002', notes='Old'").run();
    b.load(a.file(format),format);
    b.db.prepare("UPDATE games SET title='Melee', norm_title='melee', status='unset', beaten_on=NULL, notes=NULL").run();
    a.remember(30,null,'N64','GoldenEye 007');
    const result=b.load(a.file(format),format);
    assert.equal(result.kept_plays,1);
    assert.equal(result.entries_created,1);
    assert.deepEqual(b.totals(),[240,30]);
    const current=b.file('json').find(x=>x.title==='Melee');
    assert.equal(current.status,'unset');
    assert.ok(!current.beaten_on && !current.notes);
  });
  test(format+' • neither matching IDs on different hardware nor invalid IDs erase a release', t=>{
    const a=library(t), b=library(t);
    a.remember(90,null,'N64','GoldenEye 007');
    const [row]=a.file(format);
    const other={...row,platform:'xbox',played_on:'Xbox',playtime_minutes:22};
    const extra={...row,title:'Perfect Dark',play_id:'invalid',playtime_minutes:51};
    for (const batch of [[row,other,extra],[extra,other,row]]) b.load(batch,format);
    assert.deepEqual(b.totals(),[90,22,51]);
    assert.equal(b.file('json').some(x=>x.play_id==='invalid'),false);
  });
  test(format+' • same file twice within one import stays a single play', t=>{
    const a=library(t), b=library(t);
    a.remember(28,null);
    const [row]=a.file(format);
    assert.equal(b.load([row,{...row,copy:2}],format).entries_created,1);
    assert.deepEqual(b.totals(),[28]);
  });
  test(format+' • an old local library can recognize the original hours without an ID', t=>{
    const a=library(t);
    const id=a.remember(600,2004);
    a.db.prepare("UPDATE entries SET meta=json_remove(meta,'$.play_id')").run();
    const file=a.file(format);
    a.edit(id,295);
    assert.equal(a.load(file,format).kept_plays,1);
    assert.deepEqual(a.totals(),[295]);
    const different={...file[0],tracked_from:'2020-01-01T00:00:00.000Z'};
    assert.equal(a.load([different],format).entries_created,1);
    assert.deepEqual(a.totals(),[295,600]);
  });
}

for (const format of ['json','csv']) for (const field of ['memory_year','kept_playing','history mode']) {
  test(format+' • conflicting '+field+' without a chart window is visible in preview', t=>{
    const a=library(t), b=library(t);
    a.remember(600,null,'GameCube','Metroid Prime');
    const [row]=a.file(format);
    b.load([row],format);
    const before=b.file('json');
    if (field==='memory_year') row.memory_year=2002;
    if (field==='kept_playing') row.kept_playing=false;
    if (field==='history mode') {
      if (format==='json') row.history.mode='undated';
      else row.history_mode='undated';
    }
    const result=b.load([row],format);
    assert.equal(result.kept_plays,1);
    assert.deepEqual(result.kept_play_titles,['Metroid Prime']);
    assert.deepEqual(b.file('json'),before);
    assert.equal(b.load(a.file(format),format).kept_plays,undefined);
  });
}

test('a playthrough whose file says 0 for a date comes in once, however often the file is read', () => {
  const db = openDb(':memory:');
  const row = (history) => ({ title: 'Summer', platform: 'n64', kind: 'playthrough', played_on: 'Nintendo 64', history, tracked_from: null, playtime_minutes: 90 });
  for (const history of [{ start: 0, end: '2005-08-31T12:00:00.000Z' }, { start: '2003-01-01T12:00:00.000Z', end: 0 }, { start: 0, end: 0 }]) {
    db.prepare('DELETE FROM entries').run(); db.prepare('DELETE FROM games').run();
    for (let i = 0; i < 3; i++) importRows(db, [row(history)], { settings: {}, ownExport: true });
    assert.deepEqual(db.prepare('SELECT playtime_min FROM entries').all().map((e) => e.playtime_min), [90], JSON.stringify(history));
  }
});
