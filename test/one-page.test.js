// One game, one page, on every console: remembered plays, typed plays, accounts linked later, and the
// repair of libraries that got a second page for each console before 1.3.2.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startApp, invariantViolations } from './suite/helpers/ui-e2e-harness.js';
import { joinSplitPages, PAGES_JOINED } from '../src/services/join-pages.js';
import { applyItems, parseAccount } from '../src/services/sync.js';
import { reconcileAssumed } from '../src/services/assumed.js';
import { flushRollups } from '../src/services/rollup.js';
import { tx } from '../src/db.js';

const post = body => ({ method:'POST', body });
const bulk = '/playthroughs/bulk';
const save = (...rows) => post({ remember:true, rows });
const DAY = 86400000;
async function setup(t, runtime) {
  const s = await startApp({ runtime });
  t.after(() => s.close());
  s.account = (platform) => Number(s.db.prepare("INSERT INTO accounts(platform,name,created_at) VALUES (?,?,?)").run(platform,'My '+platform,Date.now()-60*DAY).lastInsertRowid);
  s.sync = (id, items) => tx(s.db, () => applyItems(s.db, parseAccount(s.db.prepare('SELECT * FROM accounts WHERE id=?').get(id)), items, { settings:s.app.settings.all(), now:Date.now(), initial:true }));
  s.games = () => s.db.prepare('SELECT id,title,status,merge_locked FROM games ORDER BY id').all();
  s.minutes = () => s.db.prepare('SELECT COALESCE(SUM(playtime_min),0) m FROM entries WHERE excluded=0').get().m;
  s.meta = (game, igdb, year, by='steam') => s.db.prepare('INSERT OR REPLACE INTO game_meta(game_id,igdb_id,matched_by,name,release_date,fetched_at) VALUES (?,?,?,?,?,1)').run(game,igdb,by,'x',Date.UTC(year,5,1));
  // an Xbox 360 copy with achievements and no time: Vestigo assumes hours from them
  s.assume = (game) => {
    s.app.settings.set({ assumed_hours:true });
    const e = s.db.prepare("SELECT id FROM entries WHERE game_id=? AND platform='xbox'").get(game).id;
    for (let i = 0; i < 22; i++) s.db.prepare('INSERT INTO achievements(entry_id,ach_id,name,unlocked,unlocked_at,first_seen_at,updated_at) VALUES (?,?,?,1,?,0,0)').run(e,'a'+i,'A'+i,Date.UTC(2010,2,1+i%4,20,i));
    reconcileAssumed(s.db,s.app.settings);
    flushRollups(s.db);
    const m = s.db.prepare("SELECT playtime_min m FROM entries WHERE game_id=? AND ext_id LIKE 'assumed:%'").get(game)?.m;
    assert.ok(m > 0,'hours are assumed');
    return m;
  };
  s.shelf = async (title, platform) => (await s.ok('/librarian/classics')).items.find(g => g.title===title && g.platform===platform);
  return s;
}
/** IGDB as a stand-in: one record out on several consoles. */
function igdbOf(s, records) {
  s.app.igdb.configured = () => true;
  s.app.igdb.query = async () => records;
}
const record = (id, name, year, platforms) => ({ id, name, first_release_date:Date.UTC(year,5,1)/1000, release_dates:platforms.map(p => ({ platform:{id:p}, y:year, date:Date.UTC(year,5,1)/1000, category:0, release_region:{region:'north_america'} })) });
const pick = g => ({ title:g.title, platform:g.platform, igdb_id:g.igdb_id, release_year:g.year, release_on:g.release_on, also_on:g.also_on || [], ...(g.same ? {same_game:g.same.id} : {}) });

for (const runtime of ['server','ios']) {
  test(runtime+' • Assassin’s Creed II on Steam and Xbox, remembered on Xbox 360: one page, hours once', async t => {
    const s = await setup(t,runtime);
    const title = 'Assassin\'s Creed II';
    s.sync(s.account('steam'), [{ extId:'33230', title, playtimeMin:0 }]);
    s.sync(s.account('xbox'), [{ extId:'1431504955', title, playtimeMin:0, devices:['Xbox360','XboxOne','XboxSeries'] }]);
    const [page] = s.games();
    assert.equal(s.games().length,1);
    s.meta(page.id,127,2009);
    const assumed = s.assume(page.id);
    igdbOf(s,[record(127,title,2009,[12,9,6])]);
    const found = (await s.ok('/librarian/discover?platform=x360&q=assassin')).items[0];
    assert.equal(found.same.id,page.id);
    assert.equal(found.possible,undefined);
    const row = { ...pick(found), year:2009, status:'beaten', minutes:1476 };
    const seen = await s.ok(bulk+'?dry_run=true',save(row));
    assert.equal(s.minutes(),assumed);
    const r = await s.ok(bulk,save(row));
    assert.deepEqual(r.game_ids,[page.id]);
    assert.deepEqual(seen.effect,r.change.effect);
    assert.deepEqual(s.games().map(g => [g.id,g.title,g.status]),[[page.id,title,'beaten']]);
    assert.equal(s.minutes(),1476);
    assert.equal((await s.ok('/games/'+page.id)).entries.length,3);
    assert.equal((await s.ok('/games?q=assassins%20creed%202')).total,1);
    // PlayStation 3 as well: the same page, and it is asked for no more
    const ps3 = (await s.ok('/librarian/discover?platform=ps3&q=assassin')).items[0];
    assert.equal(ps3.same.id,page.id);
    await s.ok(bulk,save({ ...pick(ps3), year:2010, minutes:60 }));
    assert.equal(s.games().length,1);
    assert.equal(s.minutes(),1536);
    for (const p of ['x360','ps3']) assert.equal((await s.ok('/librarian/discover?platform='+p+'&q=assassin')).items.length,0);
    assert.deepEqual(invariantViolations(s.db),[]);
    // Undo, last first, puts everything back, the assumed hours too
    for (const c of (await s.ok('/changes')).items.filter(c => c.kind==='playthroughs')) await s.ok('/changes/'+c.id+'/undo',post({}));
    assert.equal(s.minutes(),assumed);
    assert.equal(s.games()[0].status,'unset');
    assert.deepEqual(invariantViolations(s.db),[]);
  });

  test(runtime+' • Chaos Theory on Steam, remembered on GameCube with no hours', async t => {
    const s = await setup(t,runtime);
    const title = 'Tom Clancy\'s Splinter Cell: Chaos Theory';
    s.sync(s.account('steam'), [{ extId:'13570', title, playtimeMin:9 }]);
    const [page] = s.games();
    s.meta(page.id,555,2005);
    s.db.prepare("UPDATE games SET status='backlog'").run();
    igdbOf(s,[record(555,title,2005,[21,6])]);
    const found = (await s.ok('/librarian/discover?platform=gamecube&q=chaos')).items[0];
    await s.ok(bulk,save({ ...pick(found), status:'beaten', minutes:null }));
    assert.deepEqual(s.games().map(g => [g.title,g.status]),[[title,'beaten']]);
    assert.equal(s.minutes(),9);
  });

  test(runtime+' • hours on another make of console are other play than the hours assumed for Xbox', async t => {
    const s = await setup(t,runtime);
    s.sync(s.account('xbox'), [{ extId:'1', title:'Grid Racer', playtimeMin:0 }]);
    s.meta(1,9,2008);
    const assumed = s.assume(1);
    igdbOf(s,[record(9,'Grid Racer',2008,[9,12])]);
    const g = (await s.ok('/librarian/discover?platform=ps3&q=grid')).items[0];
    await s.ok(bulk,save({ ...pick(g), minutes:100 }));
    assert.equal(s.minutes(),assumed+100);
    reconcileAssumed(s.db,s.app.settings);
    assert.equal(s.minutes(),assumed+100);
  });

  test(runtime+' • a different game of the same name keeps its own page, by evidence or because you said so', async t => {
    const s = await setup(t,runtime);
    s.sync(s.account('steam'), [{ extId:'1', title:'Prey', playtimeMin:600 }]);
    s.meta(1,10,2017);
    igdbOf(s,[record(11,'Prey',2006,[12])]);
    const old = (await s.ok('/librarian/discover?platform=x360&q=prey')).items[0];
    assert.equal(old.same,undefined);
    await s.ok(bulk,save({ ...pick(old), minutes:60 }));
    assert.equal(s.games().length,2);
    // said by hand, where Vestigo would have joined them
    s.sync(s.account('gog'), [{ extId:'2', title:'Night Race', playtimeMin:5 }]);
    const page = s.games().at(-1).id;
    igdbOf(s,[record(20,'Night Race',2004,[8])]);
    s.meta(page,20,2004);
    const g = (await s.ok('/librarian/discover?platform=ps2&q=night')).items[0];
    assert.equal(g.same.id,page);
    assert.equal((await s.api(bulk,save({ ...pick(g), same_game:999 }))).status,409);
    const r = await s.ok(bulk,save({ ...pick(g), same_game:false, minutes:30 }));
    assert.notEqual(r.game_ids[0],page);
    // ... and no repair undoes that
    s.db.prepare('DELETE FROM settings WHERE key=?').run(PAGES_JOINED);
    assert.equal(joinSplitPages(s.db),0);
    assert.equal(s.games().length,4);
  });

  test(runtime+' • two consoles of one game picked together share one page', async t => {
    const s = await setup(t,runtime);
    const r = await s.ok(bulk,save({ title:'Mortal Kombat II', platform:'snes', minutes:60 },{ title:'Mortal Kombat II', platform:'genesis', minutes:30 }));
    assert.equal(r.game_ids.length,1);
    assert.deepEqual(s.games().map(g => [g.title,g.merge_locked]),[['Mortal Kombat II',0]]);
    assert.equal(s.minutes(),90);
    await s.ok('/changes/'+r.change.id+'/undo',post({}));
    assert.equal(s.games().length,0);
  });

  test(runtime+' • a game typed by hand on another console, and an account linked later, join the page', async t => {
    const s = await setup(t,runtime);
    const first = await s.ok('/games',post({ title:'Mortal Kombat II', played_on:'SNES', history:{ minutes:60 } }));
    const second = await s.ok('/games',post({ title:'Mortal Kombat II', played_on:'Genesis', history:{ minutes:30 } }));
    assert.equal(second.id,first.id);
    s.sync(s.account('steam'), [{ extId:'5', title:'Mortal Kombat II', playtimeMin:12 }]);
    assert.equal(s.games().length,1);
    assert.equal(s.minutes(),102);
    // and one play can still be taken off onto its own page
    const e = s.db.prepare("SELECT id FROM entries WHERE playtime_min=30").get().id;
    await s.ok('/entries/'+e+'/split',post({}));
    assert.equal(s.games().length,2);
    assert.equal(s.minutes(),102);
    s.db.prepare('DELETE FROM settings WHERE key=?').run(PAGES_JOINED);
    assert.equal(joinSplitPages(s.db),0);
    assert.equal(s.games().length,2);
  });

  test(runtime+' • the repair joins what was split, counts hours once, runs once and can be undone', async t => {
    const s = await setup(t,runtime);
    const steam = s.account('steam'), xbox = s.account('xbox');
    const RE4 = 'Resident Evil 4', AC = 'Assassin\'s Creed II', CT = 'Tom Clancy\'s Splinter Cell: Chaos Theory';
    s.sync(steam,[{ extId:'1', title:AC, playtimeMin:0 },{ extId:'2', title:CT, playtimeMin:9 },{ extId:'3', title:RE4, playtimeMin:1898 },{ extId:'5', title:'Prey', playtimeMin:673 }]);
    s.sync(xbox,[{ extId:'9', title:AC, playtimeMin:0, devices:['Xbox360','XboxOne'] }]);
    const id = title => s.db.prepare('SELECT id FROM games WHERE title=?').get(title)?.id;
    // (the 2005 release on Steam, a page of its own beside the 2023 one)
    s.sync(steam,[{ extId:'4', title:'Resident Evil 4 (2005)', playtimeMin:4 }]);
    s.meta(id(AC),127,2009); s.meta(id(CT),555,2005); s.meta(id(RE4),700,2023); s.meta(id('Resident Evil 4 (2005)'),701,2005); s.meta(id('Prey'),10,2017);
    const assumed = s.assume(id(AC));
    // the pages 1.3.1 made
    const split = async (title, system, platform, pid, year, minutes, igdb) => {
      igdbOf(s,[record(igdb,title,year,[pid])]);
      const g = (await s.ok(`/librarian/discover?platform=${platform}&q=${encodeURIComponent(title.slice(0,8)+igdb)}`)).items[0];
      const r = await s.ok(bulk,save({ ...pick(g), ...(g.same ? { same_game:false } : {}), status:'beaten', minutes }));
      s.db.prepare("UPDATE entries SET meta=json_remove(meta,'$.memory.apart')").run();
      assert.equal(s.db.prepare('SELECT title FROM games WHERE id=?').get(r.game_ids[0]).title,`${title} (${year}) (${system})`);
      return r.game_ids[0];
    };
    await split(AC,'Xbox 360','x360',12,2009,1476,127);
    await split(CT,'GameCube','gamecube',21,2005,null,555);
    await split(RE4,'GameCube','gamecube',21,2005,2400,702);
    const prey = await split('Prey','Xbox 360','x360',12,2006,60,11);
    s.db.prepare('DELETE FROM settings WHERE key=?').run(PAGES_JOINED);
    const before = s.minutes();
    assert.equal(joinSplitPages(s.db),3);
    assert.deepEqual(s.games().map(g => g.title).sort(),[AC,'Prey','Prey (2006) (Xbox 360)',RE4,'Resident Evil 4 (2005)',CT].sort());
    assert.equal(s.minutes(),before-assumed);
    const total = async title => (await s.ok('/games/'+id(title))).minutes;
    assert.equal(await total(AC),1476);
    assert.equal(await total('Resident Evil 4 (2005)'),2404);
    assert.equal(await total(RE4),1898);
    assert.equal(s.db.prepare('SELECT status FROM games WHERE id=?').get(id(CT)).status,'beaten');
    assert.ok(s.db.prepare('SELECT 1 FROM games WHERE id=?').get(prey));
    assert.equal((await s.ok('/duplicates')).counts.suggestions,0);
    assert.deepEqual(invariantViolations(s.db),[]);
    assert.equal(joinSplitPages(s.db),0);
    for (const c of (await s.ok('/changes')).items.filter(c => c.kind==='merge')) await s.ok('/changes/'+c.id+'/undo',post({}));
    assert.equal(s.minutes(),before);
    assert.equal(s.games().length,9);
    assert.equal(joinSplitPages(s.db),0);
    assert.deepEqual(invariantViolations(s.db),[]);
  });

  test(runtime+' • the repair joins two consoles split from each other, with no first page', async t => {
    const s = await setup(t,runtime);
    for (const platform of ['snes','genesis']) await s.ok(bulk,save({ title:'Mortal Kombat II', platform, same_game:false, minutes:60 }));
    // (as 1.3.1 left them, picked together)
    s.db.prepare("UPDATE entries SET meta=json_remove(meta,'$.memory.apart')").run();
    s.db.prepare("UPDATE games SET title='Mortal Kombat II (SNES)',norm_title='mortal kombat 2 snes',merge_locked=1 WHERE id=1").run();
    s.db.prepare("UPDATE entries SET title='Mortal Kombat II (SNES)' WHERE game_id=1").run();
    assert.equal(s.games().length,2);
    s.db.prepare('DELETE FROM settings WHERE key=?').run(PAGES_JOINED);
    assert.equal(joinSplitPages(s.db),1);
    assert.deepEqual(s.games().map(g => [g.title,g.merge_locked]),[['Mortal Kombat II',0]]);
    assert.equal(s.minutes(),120);
    assert.deepEqual(invariantViolations(s.db),[]);
  });

  test(runtime+' • one damaged page does not stop the repair of the others, and the repair still runs once', async t => {
    const s = await setup(t,runtime);
    for (const title of ['Mortal Kombat II','NBA Jam']) for (const platform of ['snes','genesis']) await s.ok(bulk,save({ title, platform, same_game:false, minutes:60 }));
    s.db.prepare("UPDATE entries SET meta=json_remove(meta,'$.memory.apart')").run();
    // (as 1.3.1 left them; the damaged one comes first)
    const [bad, good] = ['Mortal Kombat II','NBA Jam'].map(title => {
      const { id } = s.db.prepare("SELECT g.id FROM games g JOIN entries e ON e.game_id=g.id WHERE e.title LIKE ? ORDER BY g.id").get(title+'%');
      s.db.prepare("UPDATE games SET title=?,norm_title=?,merge_locked=1 WHERE id=?").run(title+' (SNES)',title.toLowerCase()+' snes',id);
      s.db.prepare("UPDATE entries SET title=? WHERE game_id=?").run(title+' (SNES)',id);
      return id;
    });
    assert.ok(bad < good);
    const { meta } = s.db.prepare('SELECT meta FROM entries WHERE game_id=?').get(bad);
    s.db.prepare('UPDATE entries SET meta=? WHERE game_id=?').run('{damaged',bad);
    s.db.prepare('DELETE FROM settings WHERE key=?').run(PAGES_JOINED);
    const said = [];
    assert.equal(joinSplitPages(s.db,{ warn:m => said.push(m) }),1);
    // (the damaged page, and the other half of the pair, which reads it)
    assert.equal(said.length,2);
    assert.ok(s.db.prepare('SELECT 1 FROM settings WHERE key=?').get(PAGES_JOINED));
    assert.equal(s.db.prepare("SELECT COUNT(*) n FROM games WHERE title LIKE 'NBA Jam%'").get().n,1);
    assert.equal(joinSplitPages(s.db),0);
    s.db.prepare('UPDATE entries SET meta=? WHERE game_id=?').run(meta,bad);
    assert.equal(s.db.prepare("SELECT COUNT(*) n FROM games WHERE title LIKE 'Mortal Kombat II%'").get().n,2);
    assert.equal(s.minutes(),240);
    assert.deepEqual(invariantViolations(s.db),[]);
  });

  test(runtime+' • a play split off stays off, and a third console joins the first page, not one of its own', async t => {
    const s = await setup(t,runtime);
    const T = 'Mortal Kombat II', page = title => s.db.prepare('SELECT game_id g FROM entries WHERE playtime_min=?').get(title).g;
    s.sync(s.account('steam'),[{ extId:'1', title:T, playtimeMin:50 }]);
    await s.ok(bulk,save({ title:T, platform:'snes', minutes:100 }));
    await s.ok('/entries/'+s.db.prepare('SELECT id FROM entries WHERE playtime_min=100').get().id+'/split',post({}));
    s.sync(s.account('xbox'),[{ extId:'9', title:T, playtimeMin:7 }]);
    await s.ok(bulk,save({ title:T, platform:'genesis', minutes:9 }));
    assert.equal(s.games().length,2);
    assert.deepEqual([50,7,9].map(page),[1,1,1]);
    assert.notEqual(page(100),1);
    // the page 1.3.1 made for the third console, beside those two
    s.db.prepare("INSERT INTO games(title,norm_title,merge_locked,created_at,updated_at) VALUES (?,?,1,0,0)").run(T+' (Genesis / Mega Drive)','mortal kombat 2 genesis');
    const third = s.db.prepare('SELECT max(id) id FROM games').get().id;
    s.db.prepare('UPDATE entries SET game_id=?,title=? WHERE playtime_min=9').run(third,T+' (Genesis / Mega Drive)');
    s.db.prepare('DELETE FROM settings WHERE key=?').run(PAGES_JOINED);
    assert.equal(joinSplitPages(s.db),1);
    assert.deepEqual([50,7,9].map(page),[1,1,1]);
    assert.equal(s.games().length,2);
    assert.equal(s.minutes(),166);
  });

  test(runtime+' • two pages that may be different games of one name are not guessed between', async t => {
    const s = await setup(t,runtime);
    const T = 'Space Taxi Quest';
    for (let i = 0; i < 2; i++) await s.ok('/games',post({ title:T, merge:false }));
    igdbOf(s,[record(77,T,2001,[21])]);
    const g = (await s.ok('/librarian/discover?platform=gamecube&q='+encodeURIComponent(T))).items[0];
    assert.equal(g.same,undefined);
  });
}
