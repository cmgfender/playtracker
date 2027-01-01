import test from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { reinferEntry } from '../src/services/inference.js';
import { knownLaunch } from '../src/services/release-evidence.js';

const day = year => new Date(year,3,1,12).getTime();
function file(t,first,last,extra={}) {
  const db = openDb(':memory:');
  t.after(() => db.close());
  db.exec("INSERT INTO games(id,title,norm_title,created_at,updated_at) VALUES(1,'Advance Wars','advance wars',1,1)");
  db.prepare(`INSERT INTO entries(id,game_id,platform,ext_id,title,baseline_min,playtime_min,first_seen_at,hist)
    VALUES(1,1,'gba','import:advance wars','Advance Wars',240,240,?,?)`).run(day(2025),JSON.stringify({tracking_start:day(2025),first_played_at:day(first),last_played_at:day(last),...extra}));
  assert.equal(knownLaunch(db.prepare('SELECT * FROM entries').get()),'2001');
  const read = () => {
    reinferEntry(db,1);
    const h=JSON.parse(db.prepare('SELECT hist FROM entries').get().hist);
    assert.equal(h.first_played_at,day(first));
    assert.equal(h.last_played_at,day(last));
    assert.equal(db.prepare("SELECT SUM(minutes) n FROM sessions WHERE entry_id=1").get().n,240);
    return db.prepare("SELECT window_start FROM sessions WHERE kind='estimate' ORDER BY window_start").all().map(x=>x.window_start);
  };
  const firstRead = read();
  assert.deepEqual(read(),firstRead);
  return firstRead;
}
test('a year-only launch holds back impossible imported history without losing minutes',t => {
  assert.deepEqual(file(t,1998,1999),[]);
});
test('an imported span crossing a known release year starts in that year or later',t => {
  const dates=file(t,1998,2002);
  assert.ok(dates.length);
  assert.ok(dates.every(d => new Date(d).getFullYear()>=2001));
});
test('re-estimating an older file leaves the user’s explicit dates in place',t => {
  const dates=file(t,1998,2002,{manual:{start:day(2003),end:day(2004),coarse:true}});
  assert.ok(dates.length && dates.every(d=>d>=new Date(2003,0,1).getTime()));
});
