// What an hour cost: a price on a game, a monthly price on a subscription, and the answer worked out
// from the hours already counted. Nothing shows until a price is typed.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './suite/helpers/library-harness.js';
import { cents } from '../src/services/cost.js';

let t;
before(async () => { t = await startApp(); });
after(() => t.close());
const paid = (id) => t.db.prepare('SELECT paid FROM games WHERE id = ?').get(id).paid;
const DAY = 86_400_000;
const at = (iso) => new Date(`${iso}T18:00:00`).getTime();

test('an amount is read in hundredths, and only a plain amount', () => {
  assert.equal(cents('59.99'), 5999);
  assert.equal(cents('59,99'), 5999);
  assert.equal(cents(60), 6000);
  assert.equal(cents(19.99), 1999, 'no fraction of a cent');
  assert.equal(cents(''), null);
  assert.equal(cents(null), null);
  assert.equal(cents('0'), 0, 'free is a price');
  for (const bad of ['-5', '5.999', 'abc', '1e3', '$5', ' ', true, [5], {}, '100001', Infinity, NaN]) {
    if (bad === ' ') { assert.equal(cents(bad), null); continue; }
    assert.throws(() => cents(bad), /must be a number|at most/, String(bad));
  }
});

test('nothing to show until a price is typed', async () => {
  const g = await t.createGame('Cost None'); await t.logSession(g.id, 120, Date.now() - DAY);
  assert.equal(g.paid, null);
  const c = (await t.get('/stats/cost')).data;
  assert.deepEqual([c.currency, c.games, c.subscriptions], ['USD', [], []]);
  assert.deepEqual(c.bought, { games: 0, paid: 0, minutes: 0, per_hour: null });
});

test('a game: set, read, cleared, refused; an hour is what you paid over the hours counted', async () => {
  const g = await t.createGame('Cost Game'); await t.logSession(g.id, 90, Date.now() - DAY);
  let r = await t.patch(`/games/${g.id}`, { paid: '60' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.paid, 60);
  assert.equal(paid(g.id), 6000);
  let c = (await t.get('/stats/cost')).data;
  assert.deepEqual(c.games.map((x) => [x.title, x.paid, x.minutes, x.per_hour]), [['Cost Game', 60, 90, 40]]);
  // another change leaves it alone
  await t.patch(`/games/${g.id}`, { favorite: true });
  assert.equal(paid(g.id), 6000);
  for (const bad of ['-1', 'lots', '1.234', 100001, {}]) assert.equal((await t.patch(`/games/${g.id}`, { paid: bad })).status, 400, String(bad));
  assert.equal(paid(g.id), 6000);
  // a game not played has a price and no hour; it goes last
  const u = await t.createGame('Cost Unplayed'); await t.patch(`/games/${u.id}`, { paid: 19.99 });
  c = (await t.get('/stats/cost')).data;
  assert.deepEqual(c.games.map((x) => [x.title, x.per_hour]), [['Cost Game', 40], ['Cost Unplayed', null]]);
  assert.deepEqual(c.bought, { games: 2, paid: 79.99, minutes: 90, per_hour: 53.33 });
  r = await t.patch(`/games/${g.id}`, { paid: null });
  assert.equal(r.data.paid, null);
  assert.equal(paid(g.id), null);
  await t.patch(`/games/${u.id}`, { paid: '' });
  assert.equal(paid(u.id), null);
});

test('a copy that does not count adds no hours', async () => {
  const g = await t.createGame('Cost Excluded'); await t.logSession(g.id, 60, Date.now() - DAY);
  await t.patch(`/games/${g.id}`, { paid: 30 });
  const entry = t.db.prepare('SELECT id FROM entries WHERE game_id = ?').get(g.id).id;
  t.db.prepare('UPDATE entries SET excluded = 1 WHERE id = ?').run(entry);
  const row = (await t.get('/stats/cost')).data.games.find((x) => x.id === g.id);
  assert.deepEqual([row.minutes, row.per_hour], [0, null]);
  await t.patch(`/games/${g.id}`, { paid: null });
});

test('a subscription: its monthly price for each month with play, over those games\' hours', async () => {
  const a = await t.createGame('Cost Sub A'); const b = await t.createGame('Cost Sub B'); const other = await t.createGame('Cost Sub Other');
  await t.patch(`/games/${a.id}`, { have: 'subscription', have_via: 'Game Pass' });
  await t.patch(`/games/${b.id}`, { have: 'subscription', have_via: 'game  pass' });
  await t.patch(`/games/${other.id}`, { have: 'subscription', have_via: 'PS Plus' });
  await t.logSession(a.id, 120, at('2026-03-10')); await t.logSession(a.id, 60, at('2026-03-20'));
  await t.logSession(b.id, 180, at('2026-03-21')); await t.logSession(b.id, 240, at('2026-05-02'));
  await t.logSession(other.id, 60, at('2026-04-02'));
  // named, without a price: listed with what is known, no cost
  let c = (await t.get('/stats/cost')).data;
  let gp = c.subscriptions.find((x) => /game pass/i.test(x.name));
  assert.deepEqual([gp.monthly, gp.months, gp.cost, gp.minutes, gp.games, gp.per_hour], [null, 2, null, 600, 2, null]);
  let r = await t.put('/subscriptions', { name: ' Game  Pass ', monthly: '20' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(r.data.subscriptions, [{ name: 'Game Pass', monthly: 20 }]);
  c = (await t.get('/stats/cost')).data;
  gp = c.subscriptions.find((x) => x.name === 'Game Pass');
  // March and May: two months, 40 over 10 hours
  assert.deepEqual([gp.monthly, gp.months, gp.cost, gp.minutes, gp.games, gp.per_hour], [20, 2, 40, 600, 2, 4]);
  assert.equal(c.subscriptions.find((x) => x.name === 'PS Plus').cost, null);
  assert.equal(c.subscriptions[0].name, 'Game Pass', 'the priced one first');
  // the settings the page reads carry it; refused shapes change nothing
  assert.deepEqual((await t.get('/settings')).data.subscriptions, { 'game pass': { name: 'Game Pass', monthly: 2000 } });
  for (const body of [{ monthly: 5 }, { name: '', monthly: 5 }, { name: 'x'.repeat(61), monthly: 5 }, { name: 'Game Pass', monthly: 'free' }, { name: 'Game Pass', monthly: -1 }]) assert.equal((await t.put('/subscriptions', body)).status, 400, JSON.stringify(body));
  assert.equal((await t.get('/subscriptions')).data.subscriptions[0].monthly, 20);
  // names that are also words of the language are names like any other; a name is text
  for (const name of ['constructor', '__proto__', 'toString']) {
    const g = await t.createGame(`Cost Sub ${name}`); await t.patch(`/games/${g.id}`, { have: 'subscription', have_via: name }); await t.logSession(g.id, 60, at('2026-02-03'));
    let row = (await t.get('/stats/cost')).data.subscriptions.find((x) => x.name === name);
    assert.deepEqual([row.monthly, row.cost, row.per_hour], [null, null, null], name);
    assert.equal((await t.put('/subscriptions', { name, monthly: 6 })).status, 200);
    row = (await t.get('/stats/cost')).data.subscriptions.find((x) => x.name === name);
    assert.deepEqual([row.monthly, row.months, row.cost, row.per_hour], [6, 1, 6, 6], name);
    assert.equal((await t.put('/subscriptions', { name, monthly: null })).status, 200);
  }
  for (const name of [['Game Pass'], {}, 5, true]) assert.equal((await t.put('/subscriptions', { name, monthly: 5 })).status, 400, JSON.stringify(name));
  // PUT /settings cannot write it
  await t.put('/settings', { subscriptions: 'nothing' });
  assert.equal((await t.get('/subscriptions')).data.subscriptions.length, 1);
  r = await t.put('/subscriptions', { name: 'GAME PASS', monthly: null });
  assert.deepEqual(r.data.subscriptions, []);
  assert.equal((await t.get('/stats/cost')).data.subscriptions.find((x) => /game pass/i.test(x.name)).cost, null);
});

test('the currency is a setting: three letters', async () => {
  assert.equal((await t.put('/settings', { currency: 'eur' })).status, 200);
  assert.equal((await t.get('/stats/cost')).data.currency, 'EUR');
  assert.equal((await t.put('/settings', { currency: 'euros' })).status, 400);
  assert.equal((await t.put('/settings', { currency: 'USD' })).status, 200);
});

test('a merge adds what you paid for both; Undo of a merge gives each its own back', async () => {
  const a = await t.createGame('Cost Merge', { merge: false }); const b = await t.createGame('Cost Merge', { merge: false });
  await t.patch(`/games/${a.id}`, { paid: 40 }); await t.patch(`/games/${b.id}`, { paid: 15.5 });
  const m = await t.post(`/games/${a.id}/merge`, { source_ids: [b.id] });
  assert.equal(m.status, 200, JSON.stringify(m.data));
  assert.equal(paid(a.id), 5550);
  const c = await t.createGame('Cost Merge Two', { merge: false }); const d = await t.createGame('Cost Merge Two', { merge: false });
  await t.post(`/games/${c.id}/merge`, { source_ids: [d.id] });
  assert.equal(paid(c.id), null, 'no price stays no price');
});

test('an export says what you paid, and an import fills only games without a price', async () => {
  const g = await t.createGame('Cost Export'); await t.logSession(g.id, 30, Date.now() - DAY);
  await t.patch(`/games/${g.id}`, { paid: 24.5 });
  const doc = (await t.get('/export')).data;
  assert.equal(doc.games.find((x) => x.title === 'Cost Export').paid, 24.5);
  assert.ok(!('paid' in doc.games.find((x) => x.title === 'Cost None')));
  const csv = (await t.get('/export?format=csv')).data;
  assert.equal(csv.split('\n')[0].split(',').at(-1), 'paid');
  assert.match(csv.split('\n').find((l) => l.startsWith('Cost Export,')), /,24\.5$/);
  const other = await startApp();
  try {
    const mine = await other.createGame('Cost None'); await other.patch(`/games/${mine.id}`, { paid: 5 });
    const r = await other.post('/import', doc);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const got = Object.fromEntries(other.db.prepare('SELECT title, paid FROM games').all().map((x) => [x.title, x.paid]));
    assert.equal(got['Cost Export'], 2450);
    assert.equal(got['Cost None'], 500, 'yours is kept');
  } finally { await other.close(); }
});

test('a library from before has the column after the update, and no prices', async () => {
  const cols = t.db.prepare('PRAGMA table_info(games)').all().map((c) => c.name);
  assert.ok(cols.includes('paid'));
});

test('a game hidden from the library is not named, its price and hours still count', async () => {
  const shown = await t.createGame('Cost Shown'); await t.logSession(shown.id, 60, Date.now() - DAY);
  const hidden = await t.createGame('Cost Hidden'); await t.logSession(hidden.id, 60, Date.now() - DAY);
  await t.patch(`/games/${shown.id}`, { paid: 10 });
  await t.patch(`/games/${hidden.id}`, { paid: 30 });
  const was = (await t.get('/stats/cost')).data;
  assert.ok(was.games.some((x) => x.id === hidden.id));
  await t.patch(`/games/${hidden.id}`, { hidden: true });
  const c = (await t.get('/stats/cost')).data;
  assert.deepEqual(c.games, was.games.filter((x) => x.id !== hidden.id));
  assert.deepEqual(c.bought, was.bought);
  for (const g of [shown, hidden]) await t.patch(`/games/${g.id}`, { paid: null });
});

test('one subscription, whatever the capitals of its name, accents too', async () => {
  const a = await t.createGame('Cost Club A'); const b = await t.createGame('Cost Club B');
  await t.logSession(a.id, 60, at('2026-03-10')); await t.logSession(b.id, 60, at('2026-03-12'));
  await t.patch(`/games/${a.id}`, { have: 'subscription', have_via: 'Été Club' });
  await t.patch(`/games/${b.id}`, { have: 'subscription', have_via: 'été club' });
  assert.equal((await t.put('/subscriptions', { name: 'ÉTÉ CLUB', monthly: 10 })).status, 200);
  const subs = (await t.get('/stats/cost')).data.subscriptions.filter((x) => /club/i.test(x.name));
  assert.deepEqual(subs, [{ name: 'ÉTÉ CLUB', monthly: 10, months: 1, cost: 10, minutes: 120, games: 2, per_hour: 5 }]);
  await t.put('/subscriptions', { name: 'été club', monthly: null });
});
