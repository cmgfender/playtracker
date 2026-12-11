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
  assert.match(r1.body.error, /unpacks to more than 64 MB/);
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
