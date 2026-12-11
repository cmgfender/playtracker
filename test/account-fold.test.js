// Accounts linked twice (release audit WEB-2): libraries that already have two accounts for one Steam
// sign-in are folded into one, every hour counted once, as an undoable fix; a dry run says so first.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/server.js';

const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const opened = [];
after(() => { for (const i of opened) { i.server.closeAllConnections?.(); i.close(); } });

async function start(dbFile = ':memory:') {
  const inst = createApp({ dbFile, log: quiet, scheduler: false, password: '' });
  opened.push(inst);
  await new Promise((r) => inst.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${inst.server.address().port}/api/v1`;
  const call = async (p, method = 'GET', body) => {
    const r = await fetch(base + p, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, data: await r.json().catch(() => null) };
  };
  const stop = () => { inst.server.closeAllConnections?.(); inst.close(); opened.splice(opened.indexOf(inst), 1); };
  return { inst, db: inst.app.db, sync: inst.app.sync, call, stop };
}

/** The double-click library: two Steam accounts for one SteamID, both synced; Celeste only reached the second. */
async function twinLibrary(h) {
  const add = (name, at) => Number(h.db.prepare("INSERT INTO accounts(platform, name, config, enabled, created_at) VALUES ('steam', ?, ?, 1, ?)")
    .run(name, JSON.stringify({ steam_id: '76561198000000042', api_key: 'K'.repeat(32) }), at).lastInsertRowid);
  const a = add('Steam', 1000); const b = add('Steam', 1001);
  const games = [{ extId: '1145360', title: 'Hades', playtimeMin: 600 }, { extId: '570', title: 'Dota 2', playtimeMin: 1234 }];
  await h.sync.report(a, games);
  await h.sync.report(b, [...games, { extId: '504230', title: 'Celeste', playtimeMin: 100 }]);
  // and later play on both, as two accounts each saw the same total grow
  await h.sync.report(a, [{ extId: '1145360', title: 'Hades', playtimeMin: 660 }]);
  await h.sync.report(b, [{ extId: '1145360', title: 'Hades', playtimeMin: 660 }]);
  return { a, b };
}
const total = (h) => h.db.prepare('SELECT COALESCE(SUM(playtime_min), 0) m FROM entries WHERE excluded = 0').get().m;
const sessionsAddUp = (h) => h.db.prepare("SELECT e.id, e.playtime_min t, e.baseline_min b, COALESCE((SELECT SUM(minutes) FROM sessions s WHERE s.entry_id = e.id AND s.source != 'inferred'), 0) s FROM entries e").all()
  .filter((r) => Math.abs(r.t - r.b - r.s) > 0.5);

test('dry run: says every hour is counted once after, and changes nothing', async () => {
  const h = await start();
  try {
    const { a, b } = await twinLibrary(h);
    assert.equal(total(h), 660 * 2 + 1234 * 2 + 100, 'the bug: every shared game counted twice');
    assert.deepEqual((await h.call('/accounts/duplicates')).data.groups, [{ keep: a, twins: [b], platform: 'steam', name: 'Steam' }]);
    const before = h.db.prepare('SELECT COUNT(*) n FROM sessions').get().n;
    const r = await h.call('/accounts/fold-duplicates?dry_run=true', 'POST', {});
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.folds[0].dry_run, true);
    assert.deepEqual(r.data.folds[0].effect.total, { before: 660 * 2 + 1234 * 2 + 100, after: 660 + 1234 + 100 });
    assert.equal(h.db.prepare('SELECT COUNT(*) n FROM accounts').get().n, 2, 'nothing changed');
    assert.equal(h.db.prepare('SELECT COUNT(*) n FROM sessions').get().n, before);
    assert.equal(total(h), 660 * 2 + 1234 * 2 + 100);
  } finally { h.stop(); }
});

test('fold: one account, every hour once, nothing only the twin had is lost; Undo puts both back', async () => {
  const h = await start();
  try {
    const { a, b } = await twinLibrary(h);
    const stats0 = (await h.call('/stats/lifetime')).data;
    const r = await h.call('/accounts/fold-duplicates', 'POST', {});
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const f = r.data.folds[0];
    assert.deepEqual([f.keep, f.folded, f.moved, f.dropped], [a, [b], 1, 2], 'Celeste moved, Hades and Dota kept once');
    assert.deepEqual(h.db.prepare('SELECT id FROM accounts').all().map((x) => x.id), [a]);
    assert.equal(total(h), 660 + 1234 + 100);
    const titles = h.db.prepare('SELECT g.title, e.playtime_min m, e.account_id acc FROM entries e JOIN games g ON g.id = e.game_id ORDER BY g.title').all();
    assert.deepEqual(titles.map((x) => [x.title, x.m, x.acc]), [['Celeste', 100, a], ['Dota 2', 1234, a], ['Hades', 660, a]]);
    assert.deepEqual(sessionsAddUp(h), [], 'each copy is its sessions and its history');
    assert.equal(h.db.prepare('SELECT COUNT(*) n FROM games').get().n, 3, 'one game each');
    assert.equal(h.db.prepare('SELECT COUNT(*) n FROM syncs WHERE account_id = ?').get(b).n, 0, "the twin's sync history joined the account kept");
    const stats1 = (await h.call('/stats/lifetime')).data;
    assert.ok(stats1.total_minutes < stats0.total_minutes, 'lifetime no longer doubled');
    // in Recent fixes, and undoable
    const ch = (await h.call('/changes')).data.items?.[0] ?? (await h.call('/changes')).data[0];
    assert.equal(ch.id, f.change.id);
    assert.match(ch.label, /Folded 2 Steam accounts/);
    const u = await h.call(`/changes/${f.change.id}/undo`, 'POST', {});
    assert.equal(u.status, 200, JSON.stringify(u.data));
    assert.deepEqual(h.db.prepare('SELECT id FROM accounts ORDER BY id').all().map((x) => x.id), [a, b], 'the second account is back');
    assert.equal(total(h), 660 * 2 + 1234 * 2 + 100, 'as it was');
    assert.deepEqual(h.db.prepare('SELECT account_id acc, COUNT(*) n FROM entries GROUP BY account_id ORDER BY account_id').all().map((x) => [x.acc, x.n]), [[a, 2], [b, 3]]);
    // and syncing still works on the account kept, each hour once
    await h.call('/accounts/fold-duplicates', 'POST', {});
    await h.sync.report(a, [{ extId: '1145360', title: 'Hades', playtimeMin: 700 }]);
    assert.equal(total(h), 700 + 1234 + 100);
    assert.deepEqual(sessionsAddUp(h), []);
  } finally { h.stop(); }
});

test('the server folds them once when it starts; a fold undone stays undone after a restart', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vestigo-fold-'));
  const file = path.join(dir, 'vestigo.db');
  try {
    let h = await start(file);
    await twinLibrary(h);
    h.db.prepare("DELETE FROM settings WHERE key = 'accounts_folded'").run(); // a library from before this fix
    h.stop();
    h = await start(file);
    assert.equal(h.db.prepare('SELECT COUNT(*) n FROM accounts').get().n, 1, 'folded at start');
    assert.equal(total(h), 660 + 1234 + 100);
    const ch = h.db.prepare("SELECT id FROM changes WHERE kind = 'merge-accounts'").get();
    assert.equal((await h.call(`/changes/${ch.id}/undo`, 'POST', {})).status, 200);
    h.stop();
    h = await start(file);
    assert.equal(h.db.prepare('SELECT COUNT(*) n FROM accounts').get().n, 2, 'not folded again');
    assert.equal((await h.call('/settings')).data.accounts_folded, undefined, 'bookkeeping, not a setting');
    h.stop();
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('only one account per sign-in folds: two Steam accounts with different SteamIDs, and push accounts, stay', async () => {
  const h = await start();
  try {
    const ins = (platform, cfg, at) => h.db.prepare('INSERT INTO accounts(platform, name, config, enabled, created_at) VALUES (?, ?, ?, 1, ?)').run(platform, platform, JSON.stringify(cfg), at);
    ins('steam', { steam_id: '76561198000000001', api_key: 'A'.repeat(32) }, 1);
    ins('steam', { steam_id: '76561198000000002', api_key: 'A'.repeat(32) }, 2);
    ins('custom', {}, 3); ins('custom', {}, 4);
    ins('psn', { npsso: 'abc' }, 5); ins('psn', { npsso: 'abd' }, 6);
    assert.deepEqual((await h.call('/accounts/duplicates')).data.groups, []);
    ins('psn', { npsso: 'abc' }, 7);
    assert.equal((await h.call('/accounts/duplicates')).data.groups.length, 1, 'the same PSN sign-in typed twice');
  } finally { h.stop(); }
});
