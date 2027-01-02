import test from 'node:test';
import assert from 'node:assert/strict';
import { REVIEW_PARTS, reviewPeriod } from '../public/memory-periods.js';
import { startApp, dayOf } from './suite/helpers/sessions-stats-harness.js';

const days = o => {
  const r = reviewPeriod(o);
  assert.ok(!r.error, r.error);
  return [dayOf(r.start),dayOf(r.end)];
};
test('dates of old play span the holiday or season, including the new year and leap days', () => {
  for (const [part,from,to] of [
    ['gift-1','2003-12-25','2004-01-24'], ['gift-3','2003-12-25','2004-03-24'],
    ['holidays','2003-12-25','2004-01-06'], ['christmas','2003-12-25','2003-12-31'],
    ['dec-feb','2003-12-01','2004-02-29'], ['jan-feb','2003-01-01','2003-02-28'],
    ['m7','2003-08-01','2003-08-31'], ['sep-nov','2003-09-01','2003-11-30'],
    ['q4','2003-10-01','2003-12-31'], ['year','2003-01-01','2003-12-31'],
  ]) assert.deepEqual(days({year:2003,part}), [from,to]);
  assert.deepEqual(days({year:1985,until:1989,part:'year'}),['1985-01-01','1989-12-31']);
  assert.deepEqual(days({year:2001,part:'year',release:'2001-11-11'}),['2001-11-11','2001-12-31']);
  assert.deepEqual(days({year:2001,part:'launch-3',release:'2001-11-11'}),['2001-11-11','2002-02-10']);
  assert.deepEqual(days({year:2001,part:'year',release:'2001'}),['2001-01-01','2001-12-31']);
});
test('an invalid period never becomes an invented play day', () => {
  for (const options of [{year:1991,until:1990},{year:2001,part:'launch-1',release:'2001'},{year:2001,part:'m7',release:'2001-11-11'},
    {year:2001,part:'gift-1',release:'2001-12-26'},{year:3000},{year:2001,part:'m6',limit:new Date(2001,4,1).getTime()}]) {
    const r = reviewPeriod(options);
    assert.ok(r.error);
    assert.equal(r.start,undefined);
  }
});
test('every calendar choice across 40 years respects the tracking and release boundaries', () => {
  for (let year=1980;year<2020;year++) for (const part of [...REVIEW_PARTS,'year','q1','q2','q3','q4',...Array.from({length:12},(_,i)=>'m'+i)]) {
    const limit = new Date(year+1,0,4,9).getTime();
    const r = reviewPeriod({year,part,release:year+'-01-01',limit});
    assert.ok(!r.error && r.start <= r.end && r.end <= limit && r.start >= new Date(year,0,1).getTime(),year+' '+part);
  }
});
test('a coarse answer for Golden Sun starts at launch even with a bad early file hint, without changing playtime',async t=>{
  const h=await startApp();
  t.after(()=>h.close());
  const game=await h.post('/games',{title:'Golden Sun',played_on:'Game Boy Advance',history:{minutes:600}});
  const entry=h.db.prepare('SELECT id FROM entries WHERE game_id=? AND baseline_min>0').get(game.id);
  const item=(await h.get('/history/review')).items.find(it=>it.entry_id===entry.id);
  assert.equal(item.evidence.copy_launch,'2001-11-11');
  h.db.prepare("UPDATE entries SET hist=json_set(hist,'$.first_played_at',?) WHERE id=?").run(new Date(2000,0,1).getTime(),entry.id);
  const url='/entries/'+entry.id+'/history';
  const span={first_played_at:'2001-01-01T12:00:00',last_played_at:'2001-12-31T20:00:00'};
  assert.equal((await h.call('PATCH',url,span)).status,400);
  assert.equal((await h.call('PATCH',url,{...span,coarse:true,last_played_at:'2001-03-01T12:00:00'})).status,400);
  await h.patch(url,{...span,coarse:true});
  const ctx=await h.get(url+'/context');
  assert.equal(dayOf(ctx.manual.start),'2001-11-11');
  assert.equal(ctx.minutes,600);
  assert.equal(h.db.prepare("SELECT SUM(minutes) n FROM sessions WHERE entry_id=?").get(entry.id).n,600);
});
