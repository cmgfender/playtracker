import test from 'node:test';
import assert from 'node:assert/strict';
import { startApp, invariantViolations } from './suite/helpers/ui-e2e-harness.js';

const mario = { title:'Super Mario 64', platform:'n64', year:1996, status:'beaten' };
const melee = { title:'Super Smash Bros. Melee', platform:'gamecube', year:2001, status:'beaten', minutes:60 };
const post = rows => ({method:'POST', body:{remember:true, rows}});
const path = '/playthroughs/bulk';
for (const runtime of ['ios','server']) {
  for (const [label, patch, field] of [
    ['pre-release year', { year:1998 }, 'year'],
    ['pre-release part with a duration', { part:'early' }, 'part'],
    ['pre-release part with no hours', { part:'mid',minutes:null }, 'part'],
    ['pre-release part even with later play', { part:'early',until:2004 }, 'part'],
    ['bad final year', { until:1999 }, 'until'],
    ['invalid part', { part:'winter' }, 'part'],
    ['finish before play', { status_year:1999 }, 'finish'],
    ['finish after play', { status_year:2004 }, 'finish'],
    ['negative time', { minutes:-60 }, 'hours'],
    ['more hours than the year can hold', { minutes:600000, until:2001 }, 'hours'],
  ]) {
    test(runtime + ' locates the second memory on ' + label + ' and keeps the batch intact', async t => {
      const s = await startApp({runtime});
      t.after(() => s.close());
      for (const endpoint of [path+'?dry_run=true', path]) {
        const response = await s.api(endpoint,post([mario,{...melee,...patch}]));
        assert.equal(response.status,400);
        assert.deepEqual(response.body.details,{pickIndex:1, field});
        assert.equal(s.db.prepare('SELECT COUNT(*) n FROM games').get().n,0);
      }
      assert.deepEqual(invariantViolations(s.db),[]);
    });
  }
  test(runtime + ' a launch in late fall allows a late-year memory and never dates it before launch', async t => {
    const s = await startApp({runtime});
    t.after(() => s.close());
    const rows = [mario, {...melee,part:'late'}];
    await s.ok(path+'?dry_run=true',post(rows));
    assert.equal(s.db.prepare('SELECT COUNT(*) n FROM games').get().n,0);
    const saved = await s.ok(path,post(rows));
    assert.equal(saved.game_ids.length,2);
    const days = s.db.prepare('SELECT MIN(day) first, SUM(minutes) total FROM play_days').get();
    assert.ok(days.first >= '2001-12-03');
    assert.equal(days.total,60);
    assert.deepEqual(invariantViolations(s.db),[]);
  });
}
