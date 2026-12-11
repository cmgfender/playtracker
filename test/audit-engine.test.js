// Release audit, engine area (Dec 11 2026): each test turns one finding's repro into a regression test.
// ENGINE-n refers to /release-audit/results-engine.md; WEB-n to the web area's results.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { clock, startApp, guardNetwork, restoreNetwork } from './suite/helpers/sessions-stats-harness.js';

guardNetwork();
const apps = [];
after(async () => { for (const h of apps) await h.close(); clock.uninstall(); restoreNetwork(); });
const T = (iso) => Date.parse(iso);
async function fresh(at) {
  clock.install(T(at));
  const h = await startApp();
  apps.push(h);
  return h;
}

test('ENGINE-2: sessions never add up to more than the platform total after presence saw part of the play', async () => {
  const h = await fresh('2026-02-03T14:30:00Z');
  const acc = (await h.post('/accounts', { platform: 'custom', name: 'Xbox', config: {} })).id;
  const at = async (iso, p, body) => { clock.set(T(iso)); return h.post(`/accounts/${acc}/${p}`, body); };
  const G = (m, lp) => ({ games: [{ id: 'x0', title: 'Halo 3', playtime_minutes: m, ...(lp ? { last_played_at: T(lp) } : {}) }] });
  const P = (on) => ({ playing: on ? [{ id: 'x0', title: 'Halo 3' }] : [], interval_sec: 300 });
  await at('2026-02-03T14:30:00Z', 'report', G(1560));
  await at('2026-02-25T14:30:00Z', 'presence', P(true));
  await at('2026-02-25T14:35:00Z', 'presence', P(false));
  await at('2026-02-25T14:35:00Z', 'report', G(1560, '2026-02-25T14:35:00Z'));
  await at('2026-02-25T14:45:00Z', 'report', G(1560));
  for (const t of ['12:45', '12:50', '12:55']) await at(`2026-02-26T${t}:00Z`, 'presence', P(true));
  await at('2026-02-26T13:00:00Z', 'presence', P(false));
  await at('2026-02-26T13:00:00Z', 'report', G(1778, '2026-02-26T12:00:00Z'));
  const e = h.db.prepare('SELECT e.playtime_min t, (SELECT SUM(minutes) FROM sessions s WHERE s.entry_id = e.id) s FROM entries e').get();
  assert.equal(e.s, e.t, 'sessions add up to the platform total');
});

test('ENGINE-5: a wall clock stepping back does not make the request spacer wait for the step', async () => {
  const { spacer } = await import('../src/providers/http.js');
  clock.install(T('2025-03-01T12:00:00Z'));
  const gap = spacer(50);
  await gap();
  clock.advance(-3_600_000); // NTP correction, a resumed VM, a phone's clock set by hand
  const t0 = performance.now();
  const r = await Promise.race([gap().then(() => 'ok'), new Promise((res) => setTimeout(() => res('stuck'), 2000))]);
  assert.equal(r, 'ok', 'the next call goes out after the usual gap');
  assert.ok(performance.now() - t0 < 1000);
  // and it still spaces calls
  const t1 = performance.now(); await gap(); await gap();
  assert.ok(performance.now() - t1 >= 40, 'still one call per gap');
});

// a ZIP of deflated files (as GameTrack writes them)
function zip(files) {
  const locals = []; const central = []; let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const raw = Buffer.from(text); const data = zlib.deflateRawSync(raw, { level: 9 }); const n = Buffer.from(name);
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(8, 8);
    lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(n.length, 26);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(8, 10);
    ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(raw.length, 24); ch.writeUInt16LE(n.length, 28); ch.writeUInt32LE(offset, 42);
    locals.push(lh, n, data); central.push(ch, n); offset += 30 + n.length + data.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(central.length / 2, 8); end.writeUInt16LE(central.length / 2, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}
const upload = (h, path, buf, type) => fetch(`${h.base}/api/v1${path}`, { method: 'POST', body: buf, headers: { 'content-type': type } }).then(async (r) => ({ status: r.status, body: await r.json() }));

test('ENGINE-6: a small GameTrack .zip that unpacks to hundreds of MB, or millions of rows, is refused', async () => {
  const h = await fresh('2025-03-01T12:00:00Z');
  const head = 'uuid,title,status\n';
  // 1) one file that inflates to 100 MB
  const big = zip({ 'games.csv': head + 'x'.repeat(100 * 1024 * 1024) });
  assert.ok(big.length < 1024 * 1024, `the bomb is small (${big.length} bytes)`);
  const rss0 = process.memoryUsage().rss;
  const r1 = await upload(h, '/import/gametrack', big, 'application/zip');
  assert.equal(r1.status, 413);
  assert.match(r1.body.error, /too large: it unpacks to more than 64 MB/);
  assert.ok(process.memoryUsage().rss - rss0 < 200e6, 'never inflated');
  // 2) a games.csv of 60,000 tiny rows (2 MB): too many games, nothing added
  const rows = zip({ 'games.csv': head + Array.from({ length: 60_000 }, (_, i) => `u${i},G${i},`).join('\n') });
  const r2 = await upload(h, '/import/gametrack', rows, 'application/zip');
  assert.equal(r2.status, 413);
  assert.match(r2.body.error, /more than 50,000 games/);
  assert.equal(h.db.prepare('SELECT COUNT(*) n FROM games').get().n, 0);
  // 3) other files in the export are never unpacked, however big
  const extra = zip({ 'games.csv': `${head}u1,Hades,completed`, 'images/blob.bin': 'y'.repeat(100 * 1024 * 1024) });
  const r3 = await upload(h, '/import/gametrack?dry_run=true', extra, 'application/zip');
  assert.equal(r3.status, 200, JSON.stringify(r3.body));
  // 4) a plain CSV import: the same cap on rows
  const csv = `title,hours\n${Array.from({ length: 50_001 }, (_, i) => `G${i},1`).join('\n')}`;
  const r4 = await upload(h, '/import', csv, 'text/csv');
  assert.equal(r4.status, 413);
  assert.equal(h.db.prepare('SELECT COUNT(*) n FROM games').get().n, 0);
});

const raw = (h, method, path, body, type) => fetch(`${h.base}/api/v1${path}`, { method, body: typeof body === 'string' ? body : JSON.stringify(body), headers: { 'content-type': type || 'application/json' } })
  .then(async (r) => ({ status: r.status, body: await r.json() }));

test('ENGINE-7: imported hours no one could have played are left out and named; big ones are taken and named', async () => {
  const h = await fresh('2025-03-01T17:00:00Z');
  const yam = 'media_id,source,media_type,title,image,season_number,episode_number,score,progress,status,start_date,end_date,notes,progressed_at\n,manual,game,Weird,,,,99,999999h,Completed,,,,\n,manual,game,Fine,,,,8,12h,Completed,,,,\n';
  const y = await raw(h, 'POST', '/import/yamtrack', yam, 'text/csv');
  assert.equal(y.status, 200, JSON.stringify(y.body));
  const c = await raw(h, 'POST', '/import', 'title,platform,playtime_hours\nSame in CSV,pc,999999\nGrinder,pc,25000\nOk,pc,10\n', 'text/csv');
  assert.equal(c.status, 200);
  const games = h.db.prepare('SELECT g.title, SUM(e.playtime_min) m FROM games g JOIN entries e ON e.game_id = g.id GROUP BY g.id ORDER BY g.title').all();
  assert.deepEqual(games.map((g) => [g.title, g.m]), [['Fine', 720], ['Grinder', 25000 * 60], ['Ok', 600]]);
  const yw = (y.body.warnings || []).join('\n'); const cw = (c.body.warnings || []).join('\n');
  assert.match(yw, /Weird: 999,999 hours is more than anyone could have played, so this game was left out/);
  assert.match(cw, /Same in CSV: 999,999 hours is more than anyone could have played/);
  assert.match(cw, /Grinder: 25,000 hours for one game\. Check that this is right\./);
  assert.ok(!/Ok:/.test(cw));
  // JSON rows and their sessions: the same cap
  const j = await raw(h, 'POST', '/import', { games: [{ title: 'Sessions', platform: 'pc', sessions: [{ started_at: '2024-01-01T10:00:00Z', minutes: 7_000_000 }] }] });
  assert.equal(j.status, 200);
  assert.equal(h.db.prepare("SELECT COUNT(*) n FROM games WHERE title = 'Sessions'").get().n, 0);
});

test('WEB-19 / ENGINE-12: lenient parsing says what it did not take as written', async () => {
  const h = await fresh('2025-03-01T17:00:00Z');
  // "1,234" hours, a status Vestigo doesn't know, a rating past 10, a date before 1970, a date in the future
  const r = await raw(h, 'POST', '/import?dry_run=true', 'title,platform,playtime_hours,status,rating,last_played\nCeleste,switch,"1,234",weird,11,\nOld,pc,2,,,1969-12-31\nLater,pc,2,,,2099-01-01\n', 'text/csv');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const w = r.body.warnings.join('\n');
  assert.match(w, /Celeste: "1,234" was read as 1,234 hours\. If it means 1\.234 hours, fix the file before you import it\./);
  assert.match(w, /Celeste: the status "weird" is not one Vestigo knows/);
  assert.match(w, /Celeste: the rating "11" is not a number from 0 to 10, so it was left out\./);
  assert.match(w, /Old: the last played date "1969-12-31" is before 1970, so it was left out\./);
  assert.match(w, /Later: the last played date "2099-01-01" is in the future/);
  const applied = await raw(h, 'POST', '/import', 'title,platform,playtime_hours,status,rating,last_played\nCeleste,switch,"1,234",weird,11,\nOld,pc,2,,,1969-12-31\n', 'text/csv');
  assert.equal(applied.status, 200);
  const g = h.db.prepare("SELECT g.status, g.rating, e.last_played_at FROM games g JOIN entries e ON e.game_id = g.id WHERE g.title IN ('Celeste', 'Old') ORDER BY g.title").all();
  assert.deepEqual(g.map((x) => ({ ...x })), [{ status: 'unset', rating: null, last_played_at: null }, { status: 'unset', rating: null, last_played_at: null }]);
  // a file with no header names the missing title column, and changes nothing
  const nohead = await raw(h, 'POST', '/import', 'Hades,switch,12\n', 'text/csv');
  assert.equal(nohead.status, 400);
  assert.match(nohead.body.error, /no title column.*first line is: Hades,switch,12/);
  // a header with no hours column: imported, and said
  const nohours = await raw(h, 'POST', '/import?dry_run=true', 'title,platform\nHades,switch\n', 'text/csv');
  assert.match(nohours.body.warnings.join('\n'), /no hours column/);
  // an unbalanced quote: refused with its line, never one game titled with the rest of the file
  const quote = await raw(h, 'POST', '/import', 'title,platform,playtime_hours\n"Halo 3,xbox360,80\nGears,xbox360,2\n', 'text/csv');
  assert.equal(quote.status, 400);
  assert.match(quote.body.error, /quote mark \(".*line 2 is never closed/);
  // a TrueAchievements collection in a format this Vestigo doesn't know: imported as far as it goes, and said
  const ta = await raw(h, 'POST', '/import/trueachievements?dry_run=true', { source: 'trueachievements', version: 99, games: [] });
  assert.equal(ta.status, 200);
  assert.match(ta.body.warnings.join('\n'), /newer TrueAchievements tool \(format 99\)/);
  assert.equal(h.db.prepare("SELECT COUNT(*) n FROM games WHERE title LIKE 'Halo%' OR title = 'Hades'").get().n, 0);
});

test('ENGINE-8: a total set through the API on a copy Steam syncs is undoable, and the real play Steam reports next is counted', async () => {
  const h = await fresh('2025-03-01T17:00:00Z');
  // a Steam account's readings (no network here: what a sync reads, handed to the engine)
  const acc = h.db.prepare("INSERT INTO accounts(platform, name, created_at) VALUES ('steam', 'Steam', ?) RETURNING id").get(Date.now()).id;
  const sync = h.inst.app.sync;
  const steam = async (iso, m) => { clock.set(T(iso)); await sync.report(acc, [{ extId: '620', title: 'Portal 2', playtimeMin: m, lastPlayedAt: T(iso) - 600000 }]); };
  await steam('2025-03-01T17:00:00Z', 600); // the first sync: history
  const e = h.db.prepare('SELECT id FROM entries WHERE account_id = ?').get(acc).id;
  const total = () => h.db.prepare('SELECT playtime_min m FROM entries WHERE id = ?').get(e).m;
  const sum = () => h.db.prepare('SELECT SUM(minutes) m FROM sessions WHERE entry_id = ?').get(e).m;
  assert.equal(sum(), 600);
  // the preview changes nothing
  const dry = await h.post(`/entries/${e}/playtime?dry_run=true`, { playtime_minutes: 900 });
  assert.equal(dry.dry_run, true);
  assert.equal(total(), 600);
  // the push is a fix: it shows in Recent fixes and is undone there
  clock.set(T('2025-03-01T18:00:00Z'));
  const r = await h.post(`/entries/${e}/playtime`, { playtime_minutes: 900 });
  assert.equal(r.change?.kind, 'api_total', JSON.stringify(r));
  assert.match(r.change.label, /Set Portal 2's total to 15 h through the API/);
  assert.equal(total(), 900);
  await h.post(`/changes/${r.change.id}/undo`);
  assert.equal(total(), 600, 'undone');
  assert.equal(sum(), 600);
  // pushed again, then Steam reports 720 and 920: Steam's readings are the truth, its play is counted
  await h.post(`/entries/${e}/playtime`, { playtime_minutes: 900 });
  await steam('2025-03-02T18:00:00Z', 720);
  assert.equal(total(), 720, 'the push is taken back by the lower reading');
  await steam('2025-03-03T18:00:00Z', 920);
  assert.equal(total(), 920);
  assert.equal(sum(), 920, 'sessions add up to the total');
  const play = h.db.prepare("SELECT COALESCE(SUM(minutes), 0) m FROM sessions WHERE entry_id = ? AND kind = 'play'").get(e).m;
  assert.equal(play, 120 + 200, 'the play Steam reported after the push is counted');
  // a push the platform then confirms stays (counted once)
  await h.post(`/entries/${e}/playtime`, { playtime_minutes: 980 });
  await steam('2025-03-04T18:00:00Z', 980);
  assert.equal(total(), 980);
  assert.equal(sum(), 980);
  assert.equal(JSON.parse(h.db.prepare('SELECT hist FROM entries WHERE id = ?').get(e).hist || '{}').api_push, undefined, 'the marker is gone');
  // a push account reports this way, as before
  const push = await h.post('/accounts', { platform: 'custom', name: 'Deck', config: {} });
  await h.post(`/accounts/${push.id}/report`, { games: [{ id: 'b', title: 'Balatro', playtime_minutes: 500 }] });
  const pe = h.db.prepare('SELECT id FROM entries WHERE account_id = ?').get(push.id).id;
  assert.equal((await h.call('POST', `/entries/${pe}/playtime`, { playtime_minutes: 545 })).status, 200);
  assert.equal(h.db.prepare('SELECT playtime_min m FROM entries WHERE id = ?').get(pe).m, 545);
});

test('ENGINE-4: one console typed several ways in an import is one console, also beside a playthrough', async () => {
  const h = await fresh('2025-03-01T17:00:00Z');
  const csv = 'title,platform,playtime_hours,last_played\nHalo 3,Xbox 360,80,2008-01-02\nGears of War,X360,20,2007-01-02\nFable II,xbox360,30,2009-01-02\nUncharted 4,PS4,20,2016-06-01\nBloodborne,PlayStation 4,60,2015-05-01\nHades,Steam,10,2024-01-01\nOri,Nintendo,5,2020-01-01\nMy Cab,Arcade Cabinet 3000,1,2020-01-01\n';
  assert.equal((await raw(h, 'POST', '/import', csv, 'text/csv')).status, 200);
  const g = h.db.prepare("SELECT id FROM games WHERE title = 'Halo 3'").get().id;
  await h.post(`/games/${g}/playthroughs`, { platform: 'Xbox 360', year: 2010, minutes: 600, separate: true });
  const plats = Object.fromEntries(h.db.prepare('SELECT platform, COUNT(*) n FROM entries GROUP BY platform').all().map((r) => [r.platform, r.n]));
  assert.deepEqual(plats, { x360: 4, ps4: 2, steam: 1, nintendo: 1, 'arcade-cabinet-3000': 1 });
  const lg = await h.get('/legends');
  const names = (lg.platforms || []).map((p) => `${p.name} (${p.games})`);
  assert.ok(names.includes('Xbox 360 (3)') && names.includes('PlayStation 4 (2)'), names.join(', '));
  assert.ok(!names.some((n) => /Xbox-360|Xbox360|Playstation-4/.test(n)), names.join(', '));
});

test('ENGINE-4: libraries imported before keep their play, under one key per console (migration 24)', async () => {
  const fs = await import('node:fs'); const os = await import('node:os'); const path = await import('node:path');
  const { openDb } = await import('../src/db.js');
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'vestigo-m24-')), 'lib.db');
  let db = openDb(file);
  const gid = (t) => db.prepare("INSERT INTO games(title, norm_title, created_at, updated_at) VALUES (?, lower(?), 0, 0) RETURNING id").get(t, t).id;
  const ent = (g, platform, ext, min) => db.prepare('INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, first_seen_at, last_synced_at) VALUES (NULL, ?, ?, ?, ?, ?, 0, 0) RETURNING id').get(g, platform, ext, ext, min).id;
  const a = ent(gid('Halo 3'), 'xbox-360', 'import:halo 3', 300);
  const b = ent(gid('Gears'), 'xbox360', 'import:gears', 120);
  const c = ent(gid('Bloodborne'), 'playstation-4', 'import:bloodborne', 60);
  const d = ent(gid('Ori'), 'nintendo', 'import:ori', 60);
  // the same title already under the new key: left as it is (never two rows under one key)
  const g2 = gid('Fable II'); ent(g2, 'x360', 'import:fable ii', 30); const e2 = ent(g2, 'xbox-360', 'import:fable ii', 40);
  for (const [id, m] of [[a, 300], [b, 120], [c, 60]]) db.prepare("INSERT INTO sessions(entry_id, source, kind, minutes, started_at, ended_at, window_start, window_end, created_at) VALUES (?, 'import', 'play', ?, 1700000000000, 1700000000000 + ? * 60000, 1700000000000, 1700000000000 + ? * 60000, 0)").run(id, m, m, m);
  const { flushRollups } = await import('../src/services/rollup.js');
  flushRollups(db);
  const total = db.prepare('SELECT SUM(playtime_min) m FROM entries').get().m;
  db.exec('PRAGMA user_version = 23');
  db.close();
  db = openDb(file);
  const plat = (id) => db.prepare('SELECT platform FROM entries WHERE id = ?').get(id).platform;
  assert.deepEqual([plat(a), plat(b), plat(c), plat(d), plat(e2)], ['x360', 'x360', 'ps4', 'nintendo', 'xbox-360']);
  assert.equal(db.prepare('SELECT SUM(playtime_min) m FROM entries').get().m, total, 'no minute moves');
  assert.equal(db.prepare("SELECT COUNT(*) n FROM play_days WHERE entry_id IN (?, ?, ?) AND platform NOT IN ('x360', 'ps4')").get(a, b, c).n, 0, 'rollups follow');
  assert.ok(db.prepare('SELECT COUNT(*) n FROM play_days WHERE entry_id IN (?, ?, ?)').get(a, b, c).n > 0);
  db.close();
});

const exportText = (h, q = '') => fetch(`${h.base}/api/v1/export${q}`).then((r) => r.text());

test('ENGINE-3: a CSV export, imported into an empty library, keeps two copies on one console apart', async () => {
  const h = await fresh('2025-02-01T17:00:00Z');
  assert.equal((await raw(h, 'POST', '/import', 'title,platform,playtime_hours,last_played\nHalo 3,xbox360,80,2008-01-02\n', 'text/csv')).status, 200);
  const g = h.db.prepare("SELECT id FROM games WHERE title = 'Halo 3'").get().id;
  await h.post(`/games/${g}/playthroughs`, { platform: 'Xbox 360', year: 2008, minutes: 900, separate: true });
  // a second copy of the same game on the same console, from your own earlier export
  await h.post('/import', { format: 'playtracker-export', games: [{ title: 'Portal', platform: 'pc', playtime_minutes: 300 }, { title: 'Portal', platform: 'pc', copy: 2, playtime_minutes: 120 }] });
  const copies = (x) => x.db.prepare('SELECT g.title, e.platform, e.playtime_min m, e.ext_id LIKE \'playthrough:%\' pt FROM entries e JOIN games g ON g.id = e.game_id ORDER BY g.title, e.playtime_min').all().map((r) => ({ ...r }));
  const before = copies(h);
  assert.equal(before.length, 4);
  const csv = await exportText(h, '?format=csv');
  assert.match(csv.split('\n')[0], /,copy,kind,played_on,history_coarse$/);
  const b = await fresh('2025-02-01T17:00:00Z');
  const r = await raw(b, 'POST', '/import', csv, 'text/csv');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(copies(b), before);
  assert.equal((await b.get('/stats/lifetime')).total_minutes, 4800 + 900 + 420);
  // and once more: importing the same CSV again changes nothing
  await raw(b, 'POST', '/import', csv, 'text/csv');
  assert.deepEqual(copies(b), before);
});

test('ENGINE-9: a JSON export, imported into an empty library, keeps the achievements only a file had', async () => {
  const h = await fresh('2025-03-01T17:00:00Z');
  const ta = await h.post('/import/trueachievements', { source: 'trueachievements', version: 1, gamer: 'T', read_at: new Date().toISOString(), games: [{ title: 'Fable II', platform: 'Xbox 360', achievements_won: 2, gamerscore_won: 30, minutes: 1200, started: '2008-10-21', last_win: '2008-11-30',
    achievements: [{ ta_id: '1', name: 'A', points: 10, unlocked: true, unlocked_at: '2008-10-21T20:00' }, { ta_id: '2', name: 'B', points: 20, unlocked: true, unlocked_at: '2008-11-30T20:00' }, { ta_id: '3', name: 'C', points: 50, unlocked: false, unlocked_at: null }] }] });
  assert.ok(ta.created >= 1);
  const ach = (x) => x.db.prepare('SELECT ach_id, name, unlocked, unlocked_at, points FROM achievements ORDER BY ach_id').all().map((r) => ({ ...r }));
  const before = ach(h);
  const totals = (await h.get('/achievements/overview')).totals;
  assert.equal(before.length, 3);
  const json = await exportText(h);
  const b = await fresh('2025-03-01T17:00:00Z');
  const r = await raw(b, 'POST', '/import', json);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.achievements_imported, 3);
  assert.deepEqual(ach(b), before);
  assert.deepEqual((await b.get('/achievements/overview')).totals, totals);
  assert.equal(b.db.prepare("SELECT COUNT(*) n FROM achievements WHERE source = 'trueachievements'").get().n, 3, 'where they came from is kept');
  // the same file again adds nothing
  await raw(b, 'POST', '/import', json);
  assert.deepEqual(ach(b), before);
});

// per game: minutes, sessions (count, minutes, and how each is known), status, achievements, dated history
async function picture(h) {
  const games = h.db.prepare(`SELECT g.title, g.status, g.rating,
      (SELECT SUM(e.playtime_min) FROM entries e WHERE e.game_id = g.id) minutes,
      (SELECT COUNT(*) FROM achievements a JOIN entries e ON e.id = a.entry_id WHERE e.game_id = g.id) ach,
      (SELECT COALESCE(SUM(a.unlocked), 0) FROM achievements a JOIN entries e ON e.id = a.entry_id WHERE e.game_id = g.id) unlocked
    FROM games g ORDER BY g.title`).all().map((r) => ({ ...r }));
  const sessions = h.db.prepare(`SELECT g.title, s.minutes, COALESCE(s.started_at, s.window_start) start, COALESCE(s.ended_at, s.window_end) end, s.started_at IS NULL windowed
    FROM sessions s JOIN entries e ON e.id = s.entry_id JOIN games g ON g.id = e.game_id WHERE s.kind = 'play' ORDER BY g.title, start, end, s.minutes`).all().map((r) => ({ ...r }));
  const history = h.db.prepare(`SELECT g.title, s.minutes, s.window_start, s.window_end FROM sessions s JOIN entries e ON e.id = s.entry_id JOIN games g ON g.id = e.game_id
    WHERE s.source = 'inferred' ORDER BY g.title, s.window_start, s.window_end, s.minutes`).all().map((r) => ({ ...r }));
  const undated = h.db.prepare('SELECT g.title, e.baseline_min - COALESCE((SELECT SUM(minutes) FROM sessions s WHERE s.entry_id = e.id AND s.source = \'inferred\'), 0) m FROM entries e JOIN games g ON g.id = e.game_id WHERE e.baseline_min > 0 ORDER BY g.title').all().map((r) => ({ ...r }));
  const years = {};
  for (const y of [2023, 2024, 2025, 2026]) years[y] = (await h.get(`/stats/year/${y}`)).total_minutes;
  return { games, sessions, history, undated, years, lifetime: await h.get('/stats/lifetime') };
}

test('ENGINE-1 / WEB-21 / ENGINE-9: JSON export, then import into an empty library, gives the same library', async () => {
  const h = await fresh('2026-12-11T17:00:00Z');
  const { seedDemo } = await import('../src/demo.js');
  seedDemo(h.db);
  const before = await picture(h);
  assert.ok(before.sessions.length > 300 && before.history.length > 100 && before.games.some((g) => g.ach > 0), 'a library with tracked play, dated history and achievements');
  const json = await exportText(h);
  const b = await fresh('2026-12-11T17:00:00Z');
  const r = await raw(b, 'POST', '/import', json);
  assert.equal(r.status, 200);
  const after = await picture(b);
  assert.deepEqual(after.games, before.games, 'per-game minutes, statuses, ratings, achievements');
  assert.equal(after.sessions.length, before.sessions.length, 'every tracked session (WEB-21: 336 -> 322)');
  assert.deepEqual(after.sessions, before.sessions, 'sessions, as exact times or windows');
  assert.deepEqual(after.history, before.history, 'history dated as it was (ENGINE-1)');
  assert.deepEqual(after.undated, before.undated);
  assert.deepEqual(after.years, before.years);
  assert.deepEqual(after.lifetime, before.lifetime);
  // importing it again changes nothing
  await raw(b, 'POST', '/import', json);
  assert.deepEqual((await picture(b)).sessions, before.sessions);
});

test('ENGINE-1: history Vestigo kept undated stays undated after an export and import, never dated into weeks it was tracking', async () => {
  const h = await fresh('2025-02-01T17:00:00Z');
  const acc = (await h.post('/accounts', { platform: 'custom', name: 'Xbox', config: {} })).id;
  await h.post(`/accounts/${acc}/report`, { games: [{ id: 's', title: 'Sea of Thieves', playtime_minutes: 2400 }] });
  clock.set(T('2025-03-21T02:00:00Z'));
  await h.post(`/accounts/${acc}/report`, { games: [{ id: 's', title: 'Sea of Thieves', playtime_minutes: 2490, last_played_at: T('2025-03-21T01:00:00Z') }] });
  const show = async (x) => {
    const days = (await x.get('/stats/heatmap?year=2025')).days;
    return { y2025: (await x.get('/stats/year/2025')).total_minutes, y2024: (await x.get('/stats/year/2024')).total_minutes, beforeMar20: Object.entries(days).filter(([d]) => d < '2025-03-20').reduce((a, [, m]) => a + m, 0), undated: (await x.get('/stats/lifetime')).baseline_minutes };
  };
  const before = await show(h);
  assert.deepEqual(before, { y2025: 90, y2024: 0, beforeMar20: 0, undated: 2400 });
  const json = await exportText(h);
  clock.set(T('2025-03-21T14:00:00Z'));
  const b = await fresh('2025-03-21T14:00:00Z');
  assert.equal((await raw(b, 'POST', '/import', json)).status, 200);
  assert.deepEqual(await show(b), before);
});

test('ENGINE-1: an export from before this fix (no evidence, windows as start times) still imports', async () => {
  const b = await fresh('2026-12-11T17:00:00Z');
  const old = { format: 'playtracker-export', version: 1, games: [{ title: 'Old Game', platform: 'psn', account: 'PS', playtime_minutes: 600, last_played: '2026-12-01T20:00:00Z', first_played: '2025-01-01T00:00:00Z',
    sessions: [{ started_at: '2026-11-30T08:00:00Z', ended_at: null, window_end: '2026-12-01T08:00:00Z', minutes: 43, source: 'sync' }, { started_at: '2026-11-30T08:00:00Z', ended_at: null, window_end: '2026-12-01T08:00:00Z', minutes: 43, source: 'sync' }, { started_at: '2026-12-01T19:00:00Z', ended_at: '2026-12-01T20:00:00Z', minutes: 60, source: 'sync' }] }] };
  const r = await raw(b, 'POST', '/import', old);
  assert.equal(r.status, 200);
  assert.equal(r.body.sessions, 3);
  const s = b.db.prepare("SELECT minutes, started_at IS NULL w FROM sessions WHERE kind = 'play' ORDER BY id").all().map((x) => [x.minutes, x.w]);
  assert.deepEqual(s, [[43, 1], [43, 1], [60, 0]], 'the two sittings of one window stay two windows');
  assert.equal(b.db.prepare('SELECT SUM(playtime_min) m FROM entries').get().m, 600);
});

test('ENGINE-10: re-dating all history lets the server answer meanwhile, and dates it exactly as before', async () => {
  const { seedDemo } = await import('../src/demo.js');
  const { reinferPending, reinferPendingAsync } = await import('../src/services/inference.js');
  const { flushRollups } = await import('../src/services/rollup.js');
  const inferred = (x) => JSON.stringify(x.db.prepare("SELECT entry_id, kind, minutes, window_start, window_end, confidence, basis FROM sessions WHERE source = 'inferred' ORDER BY entry_id, id").all());
  const a = await fresh('2026-12-11T17:00:00Z'); seedDemo(a.db);
  const b = await fresh('2026-12-11T17:00:00Z'); seedDemo(b.db);
  for (const x of [a, b]) { x.db.prepare('UPDATE entries SET inferred_v = 0 WHERE baseline_min > 0').run(); flushRollups(x.db); }
  const n = reinferPending(a.db, {}); flushRollups(a.db);
  let turns = 0; let done = false;
  const tick = () => { if (!done) { turns++; setImmediate(tick); } };
  setImmediate(tick);
  const m = await reinferPendingAsync(b.db, { sliceMs: 0 });
  done = true;
  assert.equal(m, n);
  assert.ok(turns >= n - 1, `other work ran between entries (${turns} turns for ${n} entries)`);
  assert.equal(inferred(b), inferred(a), 'the same history, row for row');
  // the route: answers, and a request made meanwhile is answered too
  const p = b.post('/history/reinfer', {});
  const life = await b.get('/stats/lifetime');
  assert.ok(life.total_minutes > 0);
  assert.equal((await p).entries, n);
  assert.equal(inferred(b), inferred(a));
});
