// Checkup, Add finish dates: Beaten games with no date, offered the month they were last played, as one fix.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/server.js';

const quiet = { info() {}, warn() {}, error() {}, debug() {} };

test('beaten games with no finish date are offered the month of their last play', async (t) => {
  const inst = createApp({ dbFile: ':memory:', log: quiet, scheduler: false, password: '' });
  t.after(() => { inst.server.closeAllConnections?.(); inst.close(); });
  await new Promise((r) => inst.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${inst.server.address().port}/api/v1`;
  const call = async (p, method = 'GET', body) => (await fetch(base + p, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) })).json();
  const { db } = inst.app;
  const game = (title, status, { last = new Date(2015, 4, 9, 20).getTime(), meta = {}, hist = {}, ext = title, ...dates } = {}) => {
    const id = Number(db.prepare('INSERT INTO games(title, norm_title, status, beaten_on, completed_on, started_on, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 1, 1)')
      .run(title, title, status, dates.beaten ?? null, dates.completed ?? null, dates.started ?? null).lastInsertRowid);
    db.prepare("INSERT INTO entries(game_id, platform, ext_id, title, playtime_min, baseline_min, first_seen_at, last_played_at, meta, hist) VALUES (?, 'manual', ?, ?, 60, 60, 1, ?, ?, ?)")
      .run(id, ext, title, last, JSON.stringify(meta), JSON.stringify(hist));
    return id;
  };
  const plain = game('Plain', 'beaten');
  const year = game('Only a year', 'beaten', { ext: 'playthrough:1', hist: { manual: { start: new Date(2001, 0, 1, 12).getTime(), end: new Date(2001, 11, 31, 12).getTime(), year_only: true } }, last: new Date(2001, 11, 31, 12).getTime() });
  game('Went on after the ending', 'beaten', { ext: 'playthrough:2', meta: { kept_playing: true } });
  game('Has a date', 'beaten', { beaten: '2014' });
  game('Has a 100% date', 'beaten', { completed: '2014' });
  game('Never played', 'beaten', { last: null });
  game('Started later', 'beaten', { started: '2020' });
  game('Not beaten', 'playing');
  const list = await call('/librarian/checks/beaten-dates');
  assert.deepEqual(list.items.map((x) => [x.game_id, x.value, x.sure, x.from]), [[year, '2001', false, 'last_play'], [plain, '2015-05', false, 'last_play']]);
  const fill = (await call('/librarian/checkup')).fills.find((f) => f.id === 'beaten-dates');
  assert.deepEqual([fill.count, fill.sure], [2, 0]);
  const done = await call('/librarian/checks/beaten-dates/apply', 'POST', { items: [{ game_id: plain, value: '2015-05' }] });
  assert.equal(done.count, 1);
  assert.equal(db.prepare('SELECT beaten_on d FROM games WHERE id = ?').get(plain).d, '2015-05');
  assert.match((await call('/changes')).items[0].label, /^Added 1 finish date/);
  await call(`/changes/${(await call('/changes')).items[0].id}/undo`, 'POST', {});
  assert.equal(db.prepare('SELECT beaten_on d FROM games WHERE id = ?').get(plain).d, null);
});
