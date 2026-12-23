// TETR.IO as a synced account: one total, against a stand-in written from its API page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { Settings } from '../src/services/settings.js';
import { SyncService } from '../src/services/sync.js';
import { tetrio } from '../src/providers/tetrio.js';

const HOUR = 3_600_000; const DAY = 24 * HOUR;
const quiet = { info() {}, warn() {}, error() {}, debug() {} };

function service() {
  const s = { asked: 0, user: { _id: 'a1', username: 'player', gametime: 36_059.4, ts: '2020-01-01T00:00:00.000Z' }, answer: null };
  const fetch = async (url) => {
    s.asked++; assert.equal(String(url), 'https://ch.tetr.io/api/users/player');
    return s.answer ?? Response.json({ success: true, data: s.user, cache: { status: 'hit' } });
  };
  const db = openDb(':memory:'); const svc = new SyncService({ db, settings: new Settings(db), log: quiet });
  const id = Number(db.prepare("INSERT INTO accounts(platform, name, created_at, config, state) VALUES ('tetrio', 'T', ?, ?, '{}')").run(Date.now() - 2 * DAY, JSON.stringify({ username: 'player' })).lastInsertRowid);
  return {
    s, db, error: () => svc.account(id).last_error,
    sync: async () => { const prev = globalThis.fetch; globalThis.fetch = fetch; try { await svc.sync(id); } catch { /* (read from last_error) */ } finally { globalThis.fetch = prev; } },
    entries: () => db.prepare('SELECT ext_id, playtime_min m, baseline_min b FROM entries ORDER BY id').all().map((r) => ({ ...r })),
    plays: () => db.prepare("SELECT minutes FROM sessions WHERE kind = 'play'").all().map((r) => r.minutes),
  };
}

test('the first total is history, what is added later is play', async () => {
  const { s, db, sync, entries, plays } = service();
  await sync(); assert.deepEqual(entries(), [{ ext_id: 'tetrio', m: 600, b: 600 }]); assert.equal(s.asked, 1);
  db.prepare('UPDATE entries SET last_synced_at = ?').run(Date.now() - 5 * HOUR); db.prepare('UPDATE accounts SET last_sync_at = ?').run(Date.now() - 5 * HOUR);
  s.user.gametime += 45 * 60; await sync();
  assert.equal(entries()[0].m, 645); assert.deepEqual(plays(), [45]);
});

test('hidden time, a missing player and an odd answer change nothing and say why', async () => {
  const { s, sync, entries, error } = service(); await sync();
  for (const [answer, says] of [
    [() => Response.json({ success: true, data: { ...s.user, gametime: -1 } }), /hides its play time/],
    [() => Response.json({ success: false, error: { msg: 'No such user! | Either you mistyped something, or the account no longer exists.' } }), /no player called/],
    [() => new Response('{}', { status: 404 }), /no player called/],
    [() => Response.json({ success: true, data: { _id: 'a1' } }), /did not say how long/],
    [() => Response.json({ success: true, data: null }), /did not answer with your profile/],
    [() => Response.json({ success: true, data: { ...s.user, _id: 'A'.repeat(200_000) } }), /did not answer with your profile/],
    [() => new Response('<html>', { status: 200 }), /invalid JSON/],
  ]) { s.answer = answer(); await sync(); assert.match(error(), says); assert.equal(entries()[0].m, 600); }
});

test('another player is kept apart', async () => {
  const { s, sync, entries } = service(); await sync();
  s.user = { ...s.user, _id: 'b2', gametime: 7200 }; await sync();
  assert.deepEqual(entries().map((e) => [e.ext_id, e.m]), [['tetrio', 600], ['1-tetrio', 120]]);
});

test('names', () => {
  assert.equal(tetrio.cleanConfig({ username: ' https://ch.tetr.io/u/Player ' }).username, 'player');
  assert.equal(tetrio.checkConfig({ username: 'player_1' }), null);
  assert.equal(tetrio.checkConfig({ username: '../x' }).field, 'username');
});
