// Librarian edge cases found in the Dec 14 bug pass: large regroups, heavy days behind a
// hidden game, moving more earlier play than a copy holds, and remembered plays dated
// before the release.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, invariantViolations } from './suite/helpers/ui-e2e-harness.js';

const post = body => ({ method: 'POST', body });
async function app(t) { const s = await startApp(); t.after(() => s.close()); return s; }

test('regroup joins more than 50 exact IGDB matches in one fix and one Undo', async t => {
  const s = await app(t);
  for (let i = 0; i < 60; i++) {
    await s.ok('/games', post({ title: 'Quest ' + i, merge: false }));
    await s.ok('/games', post({ title: 'Quest ' + i + ' Deluxe', merge: false }));
  }
  s.db.exec("INSERT OR REPLACE INTO game_meta(game_id,igdb_id,matched_by,fetched_at) SELECT id,1000+((id-1)/2),'manual',1 FROM games");
  const count = () => s.db.prepare('SELECT count(*) n FROM games').get().n;
  const preview = await s.ok('/igdb/regroup?dry_run=true', post({}));
  assert.equal(preview.dry_run, true);
  assert.equal(count(), 120);
  const done = await s.ok('/igdb/regroup', post({}));
  assert.equal(count(), 60);
  await s.ok('/changes/' + done.change.id + '/undo', post({}));
  assert.equal(count(), 120);
  // a hand-made batch keeps its limit of 50
  const actions = Array.from({ length: 51 }, (_, i) => ({ type: 'exclude', game: i + 1, entry: i + 1 }));
  assert.equal((await s.api('/librarian/apply?dry_run=true', post({ actions }))).status, 400);
});

test('a day over 24 hours stays in review when its first game is hidden', async t => {
  const s = await app(t);
  const a = await s.ok('/games', post({ title: 'Hidden first' }));
  const b = await s.ok('/games', post({ title: 'Visible second' }));
  // local times: in a zone far from UTC the Z-stamped evenings fall on two local days (A-2)
  await s.ok('/sessions', post({ game_id: a.id, minutes: 800, ended_at: new Date(2024, 2, 2, 20).toISOString() }));
  await s.ok('/sessions', post({ game_id: b.id, minutes: 800, ended_at: new Date(2024, 2, 2, 22).toISOString() }));
  await s.ok('/games/' + a.id, { method: 'PATCH', body: { hidden: true } });
  const days = (await s.ok('/librarian')).issues.filter(i => i.group === 'Sessions');
  assert.equal(days.length, 1);
  assert.equal(days[0].game, b.id);
  assert.equal(days[0].date, '2024-03-02');
});

test('moving more earlier play than a copy holds says how much it can move', async t => {
  const s = await app(t);
  const a = await s.ok('/games', post({ title: 'Source', history: { minutes: 100, year: 2020 } }));
  const b = await s.ok('/games', post({ title: 'Destination' }));
  const move = minutes => s.api('/librarian/apply?dry_run=true', post({ actions: [{ type: 'transfer', game: a.id, target: b.id, entry: a.entries[0].id, minutes, platform: 'PS2', year: 2020 }] }));
  const over = await move(101);
  assert.equal(over.status, 400);
  assert.match(over.body.error, /1h 40m/);
  assert.equal((await move(100)).status, 200);
  assert.deepEqual(invariantViolations(s.db), []);
});

test('Remember refuses a remembered play dated before the release on that system', async t => {
  const s = await app(t);
  const row = extra => post({ remember: true, rows: [{ title: 'Super Mario 64', platform: 'n64', minutes: 600, ...extra }] });
  for (const dates of [{ first_played_at: '1990-05-01', last_played_at: '1990-06-01' }, { last_played_at: '1995-12-01' }]) {
    const r = await s.api('/playthroughs/bulk?dry_run=true', row(dates));
    assert.equal(r.status, 400, JSON.stringify(dates));
  }
  assert.equal((await s.api('/playthroughs/bulk?dry_run=true', row({ first_played_at: '1997-05-01', last_played_at: '1997-06-01' }))).status, 200);
  assert.equal(s.db.prepare('SELECT count(*) n FROM games').get().n, 0);
});

test('the Librarian home counts dates to check even when no history is undated', async t => {
  const s = await app(t);
  await s.ok('/games', post({ title: 'Guessed', played_on: 'PS2', history: { minutes: 600 } }));
  const { issues } = await s.ok('/librarian');
  const open = issues.filter(i => i.group === 'Dates' && i.state === 'open').length;
  const overview = await s.ok('/librarian/overview');
  assert.ok(open > 0);
  assert.equal(overview.date_checks, open);
});
