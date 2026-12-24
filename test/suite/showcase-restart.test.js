import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createApp } from '../../src/server.js';
import { dayKey, isKept } from '../../src/services/stats.js';

const quiet = { info() {}, warn() {}, error() {}, debug() {}, scoped() { return quiet; }, attachDb() {}, detachDb() {} };

async function open(dbFile, answersFile) {
  const app = createApp({ dbFile, answersFile, log: quiet, scheduler: false });
  await new Promise((r) => { app.server.listen(0, '127.0.0.1', r); });
  const base = `http://127.0.0.1:${app.server.address().port}/api/v1`;
  const send = async (method, p, body) => (await fetch(base + p, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) })).json();
  return { app, db: app.app.db, get: (p) => send('GET', p), send };
}
// (all but the moment it was worked out: a range that runs until now says when that was)
const settled = (v) => JSON.parse(JSON.stringify(v, (k, x) => (k === 'generated_at' || (k === 'to' && typeof x === 'number') ? undefined : x)));

test('after a restart the TV showcase is put together from what was kept', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vg-showcase-'));
  const file = path.join(dir, 'vestigo.db');
  const answers = `${file}.answers`;
  const day = (ago) => dayKey(Date.now() - ago * 86_400_000);
  // (the race is this year's: in the first days of January they were played since the 1st)
  const lately = (ago) => (new Date().getMonth() ? ago : Math.min(ago, new Date().getDate() - 1));
  let s;
  try {
    s = await open(file, answers);
    await s.send('POST', '/import', { games: ['Halo 3', 'Halo Infinite', 'Portal 2', 'Hades'].map((title, i) => ({
      title, platform: i % 2 ? 'switch' : 'pc', playtime_minutes: 900, sessions: [{ date: day(lately(2 + i)), minutes: 90 }, { date: day(500 + i), minutes: 200 }] })) });
    const before = settled(await s.get('/showcase'));
    assert.ok(before.year_race && before.platform_years.length > 1, 'there is something to keep');
    s.app.close();

    const d = new DatabaseSync(answers, { readOnly: true });
    const keys = d.prepare('SELECT key FROM answers').all().map((r) => r.key.split('|').slice(3).join('|'));
    d.close();
    for (const k of ['showcase-race:', 'showcase-platform-years:', 'showcase-time-machine:', 'showcase-extras:', 'stats:week:', 'stats:year:', 'ach-stats:', 'legends:home:', 'milestones2:']) {
      assert.ok(keys.some((x) => x.startsWith(k)), `${k} is kept`);
    }

    s = await open(file, answers);
    assert.deepEqual(settled(await s.get('/showcase')), before, 'the same answer');
    assert.equal(isKept(s.db, `franchises:${dayKey(Date.now())}`), false, 'without the index of every series being built for it');

    // a change after the restart is seen: nothing old is shown
    await s.send('POST', '/import', { games: [{ title: 'Celeste', platform: 'pc', playtime_minutes: 5000, sessions: [{ date: day(1), minutes: 600 }] }] });
    const after = settled(await s.get('/showcase'));
    assert.equal(after.year_race.games[0].title, 'Celeste');
    s.app.close();

    s = await open(file, null);
    assert.deepEqual(settled(await s.get('/showcase')), after, 'as one that kept nothing works it out');
    s.app.close();
  } finally { s?.app.close(); s?.app.server.closeAllConnections(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a game hidden before or after a restart is never named by what was kept', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vg-showcase-'));
  const file = path.join(dir, 'vestigo.db');
  const day = (ago) => dayKey(Date.now() - ago * 86_400_000);
  // (the race is this year's: in the first days of January they were played since the 1st)
  const lately = (ago) => (new Date().getMonth() ? ago : Math.min(ago, new Date().getDate() - 1));
  const names = async (s, title) => JSON.stringify(await s.get('/showcase')).includes(title);
  let s;
  try {
    s = await open(file, `${file}.answers`);
    await s.send('POST', '/import', { games: ['Halo 3', 'Portal 2', 'Hades'].map((title, i) => ({
      title, platform: i % 2 ? 'switch' : 'pc', playtime_minutes: 3000 - i * 900, sessions: [{ date: day(1 + i), minutes: 300 - i * 90 }, { date: day(500 + i), minutes: 400 - i * 90 }] })) });
    assert.ok(await names(s, 'Halo 3') && await names(s, 'Portal 2'), 'both are named while neither is hidden');
    const id = (title) => s.db.prepare('SELECT id FROM games WHERE title = ?').get(title).id;
    const [halo, portal] = [id('Halo 3'), id('Portal 2')];

    // hidden, and restarted before anything is read again
    await s.send('PATCH', `/games/${halo}`, { hidden: true });
    s.app.close();
    s = await open(file, `${file}.answers`);
    assert.equal(await names(s, 'Halo 3'), false, 'not from what was kept while it was seen');
    // a second one, with answers kept while the first was hidden
    await s.send('PATCH', `/games/${portal}`, { hidden: true });
    s.app.close();
    s = await open(file, `${file}.answers`);
    assert.equal(await names(s, 'Halo 3') || await names(s, 'Portal 2'), false, 'nor what was kept with one hidden');
    s.app.close();
    s = await open(file, `${file}.answers`);
    assert.equal(await names(s, 'Halo 3') || await names(s, 'Portal 2'), false, 'nor what was kept with both hidden');

    // and shown again
    await s.send('PATCH', `/games/${halo}`, { hidden: false });
    s.app.close();
    s = await open(file, `${file}.answers`);
    assert.ok(await names(s, 'Halo 3'), 'back once it is shown again');
    assert.equal(await names(s, 'Portal 2'), false);
  } finally { s?.app.close(); s?.app.server.closeAllConnections(); fs.rmSync(dir, { recursive: true, force: true }); }
});
