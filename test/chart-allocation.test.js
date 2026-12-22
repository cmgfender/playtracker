import { test } from 'node:test';
import assert from 'node:assert/strict';
import { roundChartMinutes } from '../src/services/chart-minutes.js';

const day=i=>'2026-01-'+String(i+1).padStart(2,'0');
const cell=(i,j,m)=>({day:day(i),basis:j%6,estimated:+(j%6>1),platform:'p'+j,m});
test('Thirty half-minute days stay spread out across the whole month',()=>{
  const rows=Array.from({length:30},(_,i)=>cell(i,0,0.5));
  roundChartMinutes(rows);
  for(let i=0;i<30;i+=2) assert.equal(rows[i].minutes+rows[i+1].minutes,1);
});
test('The whole calendar rounds to the nearest minute even for a clipped interval',()=>{
  for(const m of [0.01,0.2,0.49,0.5,0.51,0.67,1.25,864.85]) {
    const rows=Array.from({length:31},(_,i)=>cell(i,0,m));
    roundChartMinutes(rows);
    assert.equal(rows.reduce((n,r)=>n+r.minutes,0),Math.round(31*m));
  }
});
test('Whole days and whole stacks stay exact across 2,000 calendars',()=>{
  let seed=17083;
  const rand=n=>(seed=(Math.imul(seed,1664525)+1013904223)>>>0)%n;
  for(let sample=0;sample<2000;sample++){
    const rows=[], stacks=1+rand(12), days=1+rand(31);
    const totals=Array.from({length:stacks},()=>rand(140)+1);
    const mean=totals.reduce((a,b)=>a+b)/days;
    for(const [j,m] of totals.entries()) for(let i=0;i<days;i++) rows.push(cell(i,j,m/days));
    roundChartMinutes(rows);
    const byDay=Array(days).fill(0);
    for(const r of rows) {
      assert.ok(r.minutes===Math.floor(r.m)||r.minutes===Math.ceil(r.m));
      totals[Number(r.platform.slice(1))]-=r.minutes;
      byDay[Number(r.day.slice(-2))-1]+=r.minutes;
    }
    assert.ok(totals.every(n=>n===0),'Stack drift in calendar '+sample);
    assert.ok(byDay.every(n=>n===Math.floor(mean)||n===Math.ceil(mean)),'Day drift in calendar '+sample);
  }
});
