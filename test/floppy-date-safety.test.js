import test from 'node:test';
import assert from 'node:assert/strict';
import { changes } from '../src/reporting/floppy.js';

const row = day => ({ minutes:40, score:null, status:'Completed', start_date:day, end_date:day });
const remote = day => ({ ...row(day), status:3, progress:40 });
const last = row('2026-04-02');
test('a one-day correction to a date Vestigo sent reaches Floppy, in either direction', () => {
  for (const day of ['2026-04-01','2026-04-03']) {
    assert.deepEqual(changes(remote('2026-04-02T00:00:00Z'),row(day),[last],true),{start_date:day,end_date:day});
  }
});
test('a small manual correction in Floppy is not ours to overwrite or erase', () => {
  for (const day of ['2026-04-01','2026-04-03','2026-04-04']) {
    for (const next of [null,'2026-05-12']) assert.equal(changes(remote(day+'T00:00:00Z'),row(next),[last],true),null);
  }
});
test('date-only, offset and UTC representations of the same local midnight do not cause spurious edits', () => {
  for (const stamp of ['2026-04-02','2026-04-02T00:00:00-04:00','2026-04-02T00:00:00+14:00','2026-04-01T10:00:00Z','2026-04-02T04:00:00Z']) {
    assert.equal(changes(remote(stamp),last,[last],true),null);
    assert.deepEqual(changes(remote(stamp),row('2026-06-12'),[last],true),{start_date:'2026-06-12',end_date:'2026-06-12'});
  }
});
