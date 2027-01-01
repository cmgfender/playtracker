import test from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { seedDemo } from '../src/demo.js';

for (const [month,day,hour] of [[2,10,4],[10,3,3],[10,3,4]]) {
  test(`sample accounts keep the same 4 AM sync across a clock change, month ${month+1} at ${hour}:30`, t => {
    const zone = process.env.TZ;
    process.env.TZ = 'America/New_York';
    t.after(() => { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; });
    const db = openDb(':memory:');
    t.after(() => db.close());
    const now = new Date(2026, month, day, hour, 30).getTime();
    seedDemo(db,{now,days:5});
    const times = db.prepare('SELECT started_at,COUNT(*) n FROM syncs GROUP BY started_at ORDER BY started_at').all();
    const expected = Array.from({length:hour<4 ? 5 : 6},(_,d)=>new Date(2026,month,day-5+d,4).getTime());
    assert.deepEqual(times.map(row => row.started_at),expected);
    assert.ok(times.every(row => row.n === 3));
  });
}
