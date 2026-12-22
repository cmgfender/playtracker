import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './suite/helpers/ui-e2e-harness.js';
import { flushRollups } from '../src/services/rollup.js';
import { computeStats, heatmap } from '../src/services/stats.js';

const sum = xs => xs.reduce((n,x)=>n+x,0);
function check(s) {
  assert.equal(sum(s.series.map(x=>x.minutes)), s.total_minutes);
  assert.equal(sum(s.series_estimated), s.estimated_minutes);
  assert.equal(sum(s.platforms.map(x=>x.minutes)),s.total_minutes);
  assert.equal(s.tracked_minutes + s.estimated_minutes,s.total_minutes);
  for (const [key,values] of Object.entries(s.series_by_basis)) {
    assert.equal(sum(values),s.minutes_by_basis[key]);
    if (key !== 'tracked') values.forEach((n,i)=>assert.equal(sum(Object.values(s.series_history_by_platform).map(p=>p[key]?.[i]||0)),n));
  }
  s.series.forEach((bar,i)=>{
    assert.equal(sum(Object.values(s.series_by_basis).map(row=>row[i])),bar.minutes);
    assert.equal(sum(Object.values(s.series_by_platform).map(row=>row[i]))+bar.estimated,bar.minutes);
    assert.equal(s.series_estimated[i],bar.estimated);
    assert.ok(bar.minutes>=bar.estimated && bar.estimated>=0);
  });
}
for (const runtime of ['server','ios']) test(runtime+' • chart buckets and platform stacks conserve fractional days across years',async t=>{
  const s = await startApp({runtime});
  t.after(()=>s.close());
  const insert=s.db.prepare('INSERT INTO sessions(entry_id,kind,basis,source,minutes,window_start,window_end,created_at) VALUES (?,?,?,?,?,?,?,?)');
  const cases=[['confirmed',1],['estimated',7],['anchored',9],['assumed',5],[null,3],[null,11]];
  for (const [i,[basis,m]] of cases.entries()) {
    const g=await s.ok('/games',{method:'POST',body:{title:'Game '+i, platform:i%2?'steam':'xbox'}});
    const {id}=s.db.prepare('SELECT id FROM entries WHERE game_id=?').get(g.id);
    s.db.prepare('UPDATE entries SET platform=? WHERE id=?').run(i%2?'steam':'xbox',id);
    const from=new Date(2019+i,11,31).getTime(),to=new Date(2020+i,0,2).getTime();
    insert.run(id,basis?'estimate':'play',basis,i===4?'import':'sync',m,from,to,to);
  }
  flushRollups(s.db);
  for (const estimates of ['include','only','exclude']) {
    const stats=group=>computeStats(s.db,{range:'all',now:new Date(2025,0,7).getTime(),group,estimates});
    const monthly=stats('month'), yearly=stats('year');
    assert.equal(monthly.total_minutes, estimates==='include'?36:estimates==='only'?22:14);
    for(const result of [monthly,yearly,stats('week'),stats('day')]) check(result);
    for (const year of yearly.series) assert.equal(sum(monthly.series.filter(x=>x.key.startsWith(year.key)).map(x=>x.minutes)),year.minutes);
    for (const year of [2020,2021,2022,2023,2024]) {
      const range = computeStats(s.db,{range:'year:'+year,group:'day',estimates});
      check(range);
      const grid = heatmap(s.db,{year,estimates});
      for(const day of range.series) {
        assert.equal(grid.days[day.key] ?? 0,day.minutes);
        assert.equal(grid.estimated_days[day.key] ?? 0,day.estimated);
      }
    }
  }
});

for (const runtime of ['server','ios']) test(runtime+' • simultaneous half minutes on different stacks stay on their calendar days',async t=>{
  const s = await startApp({runtime});
  t.after(()=>s.close());
  const insert=s.db.prepare('INSERT INTO sessions(entry_id,kind,basis,source,minutes,window_start,window_end,created_at) VALUES (?,?,?,?,?,?,?,?)');
  const from=new Date(2025,0,5).getTime(),to=new Date(2025,0,7).getTime();
  for (const platform of ['steam','xbox']) {
    const g=await s.ok('/games',{method:'POST',body:{title:'Game '+platform, platform}});
    const {id}=s.db.prepare('SELECT id FROM entries WHERE game_id=?').get(g.id);
    s.db.prepare('UPDATE entries SET platform=? WHERE id=?').run(platform,id);
    for (const basis of ['confirmed','estimated',null]) insert.run(id,basis?'estimate':'play',basis,'sync',1,from,to,to);
  }
  flushRollups(s.db);
  for (const [estimates,n] of [['include',3],['exclude',1],['only',2]]) {
    const stats=computeStats(s.db,{range:'all',now:to,group:'day',estimates});
    check(stats);
    assert.deepEqual(stats.series.slice(0,2).map(x=>x.minutes),[n,n]);
    assert.deepEqual(stats.platforms.map(x=>x.minutes),[n,n]);
    const heat=heatmap(s.db,{year:2025,estimates});
    assert.deepEqual(Object.values(heat.days),[n,n]);
  }
});
