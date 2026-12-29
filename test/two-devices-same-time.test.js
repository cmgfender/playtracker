// Two people, or two devices, on a platform that keeps each session (RomM, ActivityWatch): play at the
// same time counts for both, and one sitting read twice still counts once.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { applyItems } from '../src/services/sync.js';
import { othersHere, signInKeys } from '../src/services/accountmerge.js';

const MIN = 60_000; const DAY = 86_400_000;
const NOW = Date.UTC(2026, 5, 17, 20);

function world() {
  const db = openDb(':memory:');
  const account = (platform, name, config, state = {}) => {
    const id = Number(db.prepare('INSERT INTO accounts(platform, name, created_at, config, state) VALUES (?, ?, ?, ?, ?)')
      .run(platform, name, NOW - 30 * DAY, JSON.stringify(config), JSON.stringify(state)).lastInsertRowid);
    return { id, platform, name, config, state, created_at: NOW - 30 * DAY };
  };
  let n = 0;
  const read = (a, plays, title = 'Hades') => {
    const sessions = plays.map(([ago, minutes]) => ({ id: ++n, start: NOW - ago * MIN, end: NOW - (ago - minutes) * MIN, minutes, device: null }));
    applyItems(db, a, [{ extId: `x-${title}`, title, playtimeMin: sessions.reduce((t, s) => t + s.minutes, 0), sessions }], { settings: {}, now: NOW, initial: false });
  };
  const minutes = (a) => db.prepare('SELECT COALESCE(SUM(playtime_min), 0) m FROM entries WHERE account_id = ?').get(a.id).m;
  return { db, account, read, minutes };
}
const romm = (w, name, user, url = 'http://romm.test') => w.account('romm', name, { url, token: name }, { romm_user: `${user}:1` });

test('two people on one server who play the same game at the same time both keep their hours', () => {
  const w = world();
  const [ann, ben] = [romm(w, 'Ann', 7), romm(w, 'Ben', 8)];
  w.read(ann, [[300, 120]]);
  w.read(ben, [[290, 95]]);
  assert.deepEqual([w.minutes(ann), w.minutes(ben)], [120, 95]);
  assert.equal(w.db.prepare('SELECT COUNT(*) n FROM games').get().n, 1, 'one game, two copies');
});

test('two devices, each at its own address, are told apart; the same sitting under both is one', () => {
  const w = world();
  const [desk, laptop] = ['192.168.1.30', '192.168.1.31'].map((ip) => w.account('activitywatch', ip, { url: `http://${ip}:5600`, programs: 'hades.exe' }));
  w.read(desk, [[300, 120]]);
  w.read(laptop, [[290, 95], [300, 120]]);
  assert.deepEqual([w.minutes(desk), w.minutes(laptop)], [120, 95]);
});

test('one PC read by two accounts, and play another platform has, still count once', () => {
  const w = world();
  const pc = (name, programs) => w.account('activitywatch', name, { url: 'http://192.168.1.30:5600', programs });
  const [a, b] = [pc('A', 'hades.exe'), pc('B', 'hades2.exe')];
  assert.deepEqual(othersHere(w.db, b), []);
  w.read(a, [[300, 120]]);
  w.read(b, [[290, 95]]);
  assert.equal(w.minutes(b), 0);
  // (told to the server by another app: that is this platform's own rule, and stays)
  const ann = romm(w, 'Ann', 7);
  w.read(ann, [[280, 60]]);
  assert.equal(w.minutes(ann), 0);
});

test('who is somebody else: another player, or another address where no player is known', () => {
  const w = world();
  const ann = romm(w, 'Ann', 7);
  const ben = romm(w, 'Ben', 8);
  const far = romm(w, 'Far', 7, 'http://other.test');
  romm(w, 'Ann again', 7);
  w.account('questarr', 'Q', { url: 'http://q.test', token: 'x' });
  assert.deepEqual(othersHere(w.db, ann), [ben.id, far.id]);
  const unknown = w.account('romm', 'New', { url: 'http://romm.test/', token: 'n' });
  assert.deepEqual(othersHere(w.db, unknown), [far.id], 'the same address may be the same player');
});

test('one Home Assistant that watches two people: other sensors are another account, a shared one is not', () => {
  const w = world();
  const ha = (name, sensors) => w.account('homeassistant', name, { url: 'http://ha.test:8123', token: 't', sensors });
  const [ann, ben] = [ha('Ann', 'sensor.ann_playing'), ha('Ben', 'sensor.ben_playing')];
  w.read(ann, [[300, 120]]);
  w.read(ben, [[290, 95]]);
  assert.deepEqual([w.minutes(ann), w.minutes(ben)], [120, 95]);
  const both = ha('Both', 'sensor.ben_playing\nsensor.tv');
  assert.deepEqual(othersHere(w.db, both), [ann.id]);
  const keys = (a) => signInKeys('homeassistant', a.config);
  assert.ok(!keys(ann).some((k) => keys(ben).includes(k)));
  assert.ok(keys(both).some((k) => keys(ben).includes(k)), 'refused when it is connected');
});

test('a shared Home Assistant sensor or an unknown sensor list is no evidence of a second player', () => {
  for (const sensors of ['sensor.den\nsensor.tv', '']) for (const reverse of [false, true]) {
    const w = world();
    const ha = (name, list) => w.account('homeassistant', name, { url: 'http://ha.test:8123', token: 't', sensors: list });
    const a = ha('Den', 'sensor.den');
    const b = ha('Other', sensors);
    assert.deepEqual(othersHere(w.db, a), []);
    assert.deepEqual(othersHere(w.db, b), []);
    for (const account of reverse ? [b, a] : [a, b]) w.read(account, [[300, 45]]);
    assert.equal(w.minutes(a) + w.minutes(b), 45);
    w.db.close();
  }
});
