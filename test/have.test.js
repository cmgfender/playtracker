// How you have a game (bought, subscription, borrowed, disc) and from what: set and cleared on one
// game, on several at once with one Undo, filtered in the library, kept through a merge and through
// an export and import.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './suite/helpers/library-harness.js';
import { openDb, SCHEMA_VERSION } from '../src/db.js';

let t;
before(async () => { t = await startApp(); });
after(() => t.close());
const row = (id) => ({ ...t.db.prepare('SELECT have, have_via FROM games WHERE id = ?').get(id) });
const ids = (r) => r.data.items.map((g) => g.id).sort((a, b) => a - b);

test('a game says nothing until you do; set, changed and cleared', async () => {
  const g = await t.createGame('Have One');
  assert.deepEqual([g.have, g.have_via], [null, null]);
  let r = await t.patch(`/games/${g.id}`, { have: 'subscription', have_via: '  Game   Pass ' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual([r.data.have, r.data.have_via], ['subscription', 'Game Pass']);
  // from what stays when only something else is saved
  r = await t.patch(`/games/${g.id}`, { favorite: true });
  assert.deepEqual(row(g.id), { have: 'subscription', have_via: 'Game Pass' });
  // another way starts without the old "from what"; clearing the way clears from what
  r = await t.patch(`/games/${g.id}`, { have: 'borrowed' });
  assert.deepEqual(row(g.id), { have: 'borrowed', have_via: null });
  r = await t.patch(`/games/${g.id}`, { have_via: 'Sam' });
  assert.deepEqual(row(g.id), { have: 'borrowed', have_via: 'Sam' });
  r = await t.patch(`/games/${g.id}`, { have: 'borrowed' });
  assert.deepEqual(row(g.id), { have: 'borrowed', have_via: 'Sam' }, 'the same way again keeps it');
  r = await t.patch(`/games/${g.id}`, { have: null });
  assert.deepEqual([r.data.have, r.data.have_via], [null, null]);
  assert.deepEqual(row(g.id), { have: null, have_via: null });
});

test('what is refused', async () => {
  const g = await t.createGame('Have Refused');
  for (const body of [{ have: 'rented' }, { have: 7 }, { have_via: 'Game Pass' }, { have: 'disc', have_via: 'x'.repeat(61) }, { have: 'disc', have_via: 5 }]) {
    const r = await t.patch(`/games/${g.id}`, body);
    assert.equal(r.status, 400, JSON.stringify(body));
  }
  assert.deepEqual(row(g.id), { have: null, have_via: null });
  assert.equal((await t.get('/games?have=rented')).status, 400);
  assert.equal((await t.post('/games/bulk', { games: [g.id], set: { have_via: 'Game Pass' } })).status, 400);
  assert.equal((await t.post('/games/bulk', { games: [g.id], set: { have: 'disc', status: 'backlog' } })).status, 400);
});

test('the library filters by it, and by "not said"', async () => {
  const a = await t.createGame('Have Filter A'); const b = await t.createGame('Have Filter B'); const c = await t.createGame('Have Filter C');
  await t.patch(`/games/${a.id}`, { have: 'bought' });
  await t.patch(`/games/${b.id}`, { have: 'disc' });
  const only = (r) => ids(r).filter((id) => [a.id, b.id, c.id].includes(id));
  assert.deepEqual(only(await t.get('/games?have=bought&limit=5000')), [a.id]);
  assert.deepEqual(only(await t.get('/games?have=bought,disc&limit=5000')), [a.id, b.id]);
  assert.deepEqual(only(await t.get('/games?have=none&limit=5000')), [c.id]);
  assert.deepEqual(only(await t.get('/games?have=disc,none&limit=5000')), [b.id, c.id]);
});

test('several at once: one fix, one Undo, and games already so are left alone', async () => {
  const g = []; for (let i = 0; i < 3; i++) g.push(await t.createGame(`Have Bulk ${i}`));
  const all = g.map((x) => x.id);
  await t.patch(`/games/${all[0]}`, { have: 'subscription', have_via: 'PS Plus' });
  const preview = await t.post('/games/bulk?dry_run=true', { games: all, set: { have: 'subscription' } });
  assert.equal(preview.status, 200, JSON.stringify(preview.data));
  assert.deepEqual(all.map((id) => row(id).have), ['subscription', null, null], 'a preview changes nothing');
  const r = await t.post('/games/bulk', { games: all, set: { have: 'subscription' } });
  assert.deepEqual([r.data.count, r.data.unchanged], [2, 1]);
  assert.deepEqual(all.map((id) => row(id)), [{ have: 'subscription', have_via: 'PS Plus' }, { have: 'subscription', have_via: null }, { have: 'subscription', have_via: null }]);
  assert.match(r.data.change.label, /how you have 2 games/);
  assert.equal((await t.post(`/changes/${r.data.change.id}/undo`)).status, 200);
  assert.deepEqual(all.map((id) => row(id).have), ['subscription', null, null]);
  // with "from what" it is written on every one that differs
  const named = await t.post('/games/bulk', { games: all, set: { have: 'subscription', have_via: 'Game Pass' } });
  assert.equal(named.data.count, 3);
  assert.deepEqual(all.map((id) => row(id).have_via), ['Game Pass', 'Game Pass', 'Game Pass']);
  const cleared = await t.post('/games/bulk', { games: all, set: { have: null } });
  assert.equal(cleared.data.count, 3);
  assert.deepEqual(all.map((id) => row(id)), Array(3).fill({ have: null, have_via: null }));
});

test('a merge keeps what the game you keep says, and takes the other one\'s when it says nothing', async () => {
  const a = await t.createGame('Have Merge', { merge: false }); const b = await t.createGame('Have Merge', { merge: false });
  await t.patch(`/games/${b.id}`, { have: 'borrowed', have_via: 'Sam' });
  assert.equal((await t.post(`/games/${a.id}/merge`, { source_ids: [b.id] })).status, 200);
  assert.deepEqual(row(a.id), { have: 'borrowed', have_via: 'Sam' });
  const c = await t.createGame('Have Merge Two', { merge: false }); const d = await t.createGame('Have Merge Two', { merge: false });
  await t.patch(`/games/${c.id}`, { have: 'bought' });
  await t.patch(`/games/${d.id}`, { have: 'subscription', have_via: 'Game Pass' });
  assert.equal((await t.post(`/games/${c.id}/merge`, { source_ids: [d.id] })).status, 200);
  assert.deepEqual(row(c.id), { have: 'bought', have_via: null }, 'no "from what" of another way comes along');
});

test('an export says it, and an import fills only games that say nothing', async () => {
  const g = await t.createGame('Have Export'); await t.logSession(g.id, 30, Date.now() - 86_400_000);
  await t.patch(`/games/${g.id}`, { have: 'subscription', have_via: 'Game Pass' });
  const plain = await t.createGame('Have Export Plain'); await t.logSession(plain.id, 30, Date.now() - 86_400_000);
  const doc = (await t.get('/export')).data;
  const rec = doc.games.find((x) => x.title === 'Have Export');
  assert.deepEqual([rec.have, rec.have_via], ['subscription', 'Game Pass']);
  assert.ok(!('have' in doc.games.find((x) => x.title === 'Have Export Plain')));
  const csv = (await t.get('/export?format=csv')).data;
  const head = csv.split('\n')[0].split(',');
  assert.deepEqual(head.slice(-3), ['have', 'have_via', 'paid'], 'new columns go at the end');
  assert.match(csv.split('\n').find((l) => l.startsWith('Have Export,')), /,subscription,Game Pass,$/);
  // into another library
  const other = await startApp();
  try {
    const mine = await other.createGame('Have Export'); await other.patch(`/games/${mine.id}`, { have: 'disc' });
    const r = await other.post('/import', doc);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const got = Object.fromEntries(other.db.prepare('SELECT title, have, have_via FROM games').all().map((x) => [x.title, [x.have, x.have_via]]));
    assert.deepEqual(got['Have Export'], ['disc', null], 'yours is kept');
    assert.deepEqual(got['Have Export Plain'], [null, null]);
    assert.deepEqual(got['Have One'] ?? [null, null], [null, null]);
    const fresh = await other.post('/import', { games: [{ title: 'Have Typed', playtime_minutes: 10, have: ' Borrowed ', have_via: 'Sam' }, { title: 'Have Odd', playtime_minutes: 10, have: 'stolen', have_via: 'x' }] });
    assert.equal(fresh.status, 200, JSON.stringify(fresh.data));
    assert.deepEqual({ ...other.db.prepare("SELECT have, have_via FROM games WHERE title = 'Have Typed'").get() }, { have: 'borrowed', have_via: 'Sam' });
    assert.deepEqual({ ...other.db.prepare("SELECT have, have_via FROM games WHERE title = 'Have Odd'").get() }, { have: null, have_via: null });
  } finally { other.close(); }
});

test('a library from before gains the two columns and no value', () => {
  const db = openDb(':memory:');
  try {
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, SCHEMA_VERSION);
    const cols = db.prepare('PRAGMA table_info(games)').all().map((c) => c.name);
    assert.ok(cols.includes('have') && cols.includes('have_via'));
  } finally { db.close(); }
});
