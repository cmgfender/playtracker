import test from 'node:test';
import assert from 'node:assert/strict';
import {openDb} from '../src/db.js';
import {Settings} from '../src/services/settings.js';
import {findOrCreateGame, manualEntry} from '../src/services/library.js';
import {readPlaythrough, insertPlaythrough} from '../src/services/playthroughs.js';
import {exportChunks, importRows, parseCsv} from '../src/services/importer.js';
import {copyPlatform} from '../src/services/release-evidence.js';

// Start with two independent, populated libraries. The game IDs deliberately collide.
function library(t) {
  const db = openDb(':memory:');
  t.after(() => db.close());
  const settings = new Settings(db).all();
  const add = (title, console, type, status, notes, existing) => {
    const id = existing ?? findOrCreateGame(db,{title},{autoMerge:false});
    if (type === 'manual') {
      const entry = manualEntry(db,id);
      db.prepare('UPDATE entries SET meta=? WHERE id=?').run(JSON.stringify({played_on:console}),entry.id);
    } else {
      const p = readPlaythrough(db,id,{platform:console, minutes:73});
      p.separate_system = true;
      p.kept_playing = status === 'beaten';
      insertPlaythrough(db,id,p,{settings});
    }
    db.prepare('UPDATE games SET status=?, notes=? WHERE id=?').run(status,notes,id);
    return id;
  };
  const file = format => {
    const text = [...exportChunks(db,format)].join('');
    return format === 'json' ? JSON.parse(text).games : parseCsv(text);
  };
  const load = (rows, format) => importRows(db,rows,{settings,ownExport:format === 'json'});
  const state = () => db.prepare(`SELECT g.id, g.status, g.notes, e.platform, e.meta, e.playtime_min
    FROM entries e JOIN games g ON g.id=e.game_id ORDER BY g.id,e.id`).all().map(e=>
    [e.id,copyPlatform(e),e.status,e.notes,e.playtime_min]);
  return {db,add,file,load,state};
}

const pairs = [
  ['GoldenEye 007','Nintendo 64','n64','Xbox','xbox'],
  ['God of War','PS2','ps2','PlayStation 4','ps4'],
  ['Resident Evil','PlayStation','ps1','GameCube','gamecube'],
  ['Shadow of the Colossus','PS3','ps3','PS2','ps2'],
];
for (const format of ['json','csv']) {
  for (const [title,source,from,target,to] of pairs) {
    for (const src of ['manual','memory']) for (const dest of ['manual','memory']) {
      test([format,title,src,from,'into',dest,to].join(' '), t=>{
        const a=library(t), b=library(t);
        a.add(title,source,src,'beaten','Only this version');
        b.add(title,target,dest,'unset',null);
        const file=a.file(format);
        const before=b.state();
        assert.equal(file[0].played_on,src==='manual'?source:JSON.parse(a.db.prepare('SELECT meta FROM entries').get().meta).played_on);
        const result=b.load(file,format);
        assert.equal(result.entries_created,1);
        const after=b.state();
        assert.deepEqual(after[0],before[0]);
        assert.equal(after.length,2);
        assert.notEqual(after[0][0],after[1][0]);
        assert.deepEqual(after[1].slice(1),[from,'beaten','Only this version',src==='manual'?0:73]);
        assert.equal(b.load(file,format).entries_created,0);
        assert.deepEqual(b.state(),after);
        assert.equal(a.state().length,1);
        assert.equal(b.db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
      });
    }
  }

  test(format+' • reversed manual exports match consoles even when copy numbers change', t=>{
    const a=library(t), b=library(t);
    for (const system of ['Xbox','N64','PS2']) a.add('One title',system,'manual','playing',system);
    for (const system of ['PS2','Xbox','Nintendo 64']) b.add('One title',system,'manual','unset',null);
    const file=a.file(format);
    assert.equal(b.load(file.reverse(),format).entries_created,0);
    assert.deepEqual(b.state().map(r=>r.slice(1)),[
      ['ps2','playing','PS2',0], ['xbox','playing','Xbox',0], ['n64','playing','N64',0]
    ]);
    const state=b.state();
    b.load(file.reverse(),format);
    assert.deepEqual(b.state(),state);
  });

  test(format+' • two copies deliberately grouped in the source stay together', t=>{
    const a=library(t), b=library(t);
    const id=a.add('A shared game','PS2','manual','playing','Group');
    a.add('A shared game','Switch','memory','playing','Group',id);
    const file=a.file(format);
    b.load(file,format);
    assert.deepEqual(b.state(),a.state());
    b.load(file.reverse(),format);
    assert.deepEqual(b.state(),a.state());
  });
}

// A fresh single-title transfer presents no ordinal to distinguish releases.
for (const format of ['json','csv']) for (const [title,source,from,,to] of pairs) {
  test(format+' • independent '+from+' and '+to+' manual exports, then both again', t=>{
    const a=library(t), b=library(t), dest=library(t);
    a.add(title,source,'manual','beaten','First console');
    b.add(title,to,'manual','backlog','Second console');
    for (const lib of [a,b,b,a]) dest.load(lib.file(format),format);
    const rows=dest.state();
    assert.equal(rows.length,2);
    assert.notEqual(rows[0][0],rows[1][0]);
    assert.deepEqual(rows.map(row=>row.slice(1)),[
      [from,'beaten','First console',0],[to,'backlog','Second console',0]
    ]);
  });

  test(format+' • an imported '+to+' library cannot change a '+from+' memory', t=>{
    const a=library(t), dest=library(t);
    a.load([{title,platform:to,status:'beaten',notes:'From the file',playtime_minutes:333}],format);
    dest.add(title,source,'memory','unset',null);
    const before=dest.state();
    const file=a.file(format);
    dest.load(file,format);
    dest.load(file,format);
    const rows=dest.state();
    assert.equal(rows.length,2);
    assert.deepEqual(rows[0],before[0]);
    assert.notEqual(rows[0][0],rows[1][0]);
    assert.deepEqual(rows[1].slice(1),[to,'beaten','From the file',333]);
  });
}

for (const format of ['json','csv']) {
  test(format+' • exact console aliases still join the existing manual game', t=>{
    const a=library(t), b=library(t);
    a.add('One title','Nintendo 64','manual','beaten','Replacement');
    b.add('One title','N64','manual','playing','Keep my notes');
    const result=b.load(a.file(format),format);
    assert.equal(result.entries_created,0);
    b.load(a.file(format),format);
    assert.deepEqual(b.state(),[[1,'n64','playing','Keep my notes\n\nReplacement',0]]);
  });

  test(format+' • a custom console label survives two transfers', t=>{
    const a=library(t), b=library(t), c=library(t);
    a.add('Star cabin','Cabinet, left side','manual','paused','Co-op');
    b.load(a.file(format),format);
    c.load(b.file(format),format);
    assert.equal(c.file(format)[0].played_on,'Cabinet, left side');
    assert.deepEqual(c.state(),a.state());
  });
}
