import test from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './suite/helpers/ui-e2e-harness.js';
import { copyRelease } from '../src/services/release-evidence.js';

const post = body => ({method:'POST',body});
const stamp = day => Date.parse(day+'T00:00:00Z');
const route='/librarian/checks/before-release';

test('Only the right edition can supply a release date, including store names normalized to the same title',()=>{
  for(const [title, name] of [
    ['Gears of War','Gears of War: Ultimate Edition'],
    ['Devil May Cry 4','Devil May Cry 4: Special Edition'],
    ['DEATH STRANDING™',"Death Stranding: Director’s Cut"],
    ['Fallout 3','Fallout 3 - Game of the Year Edition'],
  ]) {
    const match={name,release_date:stamp('2019-01-01')};
    assert.equal(copyRelease({title,platform:'xbox'},match),null,title);
    const matching = {name:'Other Game: Special Edition',release_date:stamp('2019-01-01')};
    assert.equal(copyRelease({title:matching.name,platform:'steam'},matching),matching.release_date);
  }
});

for (const runtime of ['server','ios']) {
  test(runtime+' • original achievements stay attached to the old copy when a newer release owns the listing',async t=>{
    const s=await startApp({runtime});
    t.after(()=>s.close());
    const add=async (title,platform,devices,day,release,hardware=[])=>{
      const {id}=await s.ok('/games',post({title,merge:false}));
      const entry=s.db.prepare('SELECT id FROM entries WHERE game_id=?').get(id);
      s.db.prepare('UPDATE entries SET platform=?,meta=?,last_played_at=? WHERE id=?')
        .run(platform,JSON.stringify(devices),stamp(day),entry.id);
      s.db.prepare("INSERT INTO achievements(entry_id,ach_id,unlocked,unlocked_at,first_seen_at,updated_at) VALUES (?,'start',1,?,1,1)").run(entry.id,stamp(day));
      s.db.prepare("INSERT INTO game_meta(game_id,igdb_id,name,release_date,matched_by,fetched_at) VALUES (?,?,?,?,'title',1)").run(id,id,title,stamp(release));
      for(const system of hardware) s.db.prepare("INSERT INTO game_tags(game_id,kind,name) VALUES (?,'platform',?)").run(id,system);
      return id;
    };
    await add('Dead Space','xbox',{devices:['Xbox360','XboxOne','XboxSeries']},'2009-10-14','2023-01-27');
    await add('Legacy Stories','psn',{category:'ps4_game'},'2018-09-01','2022-01-28',['PlayStation 5','PC (Microsoft Windows)']);
    const wrong=await add('Check this one','psn',{category:'ps4_game'},'2018-09-01','2022-01-28',['PlayStation 4','PlayStation 5']);
    const count=()=>s.db.prepare('SELECT count(*) n FROM achievements').get().n;
    assert.deepEqual((await s.ok(route)).items.map(x=>x.game_id),[wrong]);
    assert.equal(count(),3);
  });
  test(runtime+' • legacy dates between the catalog and North American launch ask about region without offering a rewrite',async t=>{
    const s=await startApp({runtime});
    t.after(()=>s.close());
    const title='Super Smash Bros. Melee';
    const {game_ids:[game]}=await s.ok('/playthroughs/bulk',post({rows:[{title:'Legacy title',platform:'gamecube',first_played_at:'2001-11-21',last_played_at:'2002-04-27',minutes:6000}]}));
    s.db.prepare('UPDATE games SET title=?').run(title);
    s.db.prepare('UPDATE entries SET title=?').run(title);
    s.db.prepare("INSERT INTO game_meta(game_id,igdb_id,name,release_date,matched_by,fetched_at) VALUES (?,1,?,?,'manual',1)").run(game,title,stamp('2001-11-21'));
    const {items:[item]}=await s.ok(route);
    assert.equal(item.why.catalog_day,'2001-11-21');
    assert.equal(item.why.released,'2001-12-03');
    assert.equal(item.why.from,'yours');
    const review=(await s.ok('/librarian')).issues.find(i=>i.game===game && i.group==='Dates');
    assert.match(review.why,/North America/);
    assert.equal(!!review.optional_date,false,'a conflicting release remains in Review');
    assert.equal((await s.ok('/librarian/overview')).optional_dates,0);
    assert.equal((await s.ok('/librarian/overview')).launches,0);
    assert.equal((await s.ok('/games/'+game)).minutes,6000);
  });
}
